const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./where-questions-appear-model.js');

test('default mode inheritance follows 06-context-model-in-a-lesson rules', () => {
  const s = M.createInitialState();
  assert.equal(M.getInheritedMode(s, 'root', 0, false, 'main'), 'path_index');
  assert.equal(M.getInheritedMode(s, 'd1_1', 0, false), 'full');
  assert.equal(M.getInheritedMode(s, 'd1_1', 0, true), 'full');
  assert.equal(M.getInheritedMode(s, 'd1', 0, true), 'path_index');
  // Deep dive dd_1 carried Full context -> doubts inside dd_1 inherit Full context
  assert.equal(M.getInheritedMode(s, 'root', 0, false, 'dd_1'), 'full');
});

test('multiple doubts on the same passage get distinct labels and share the block', () => {
  const s = M.createInitialState();
  const existing = M.getDoubtsForBlock(s, 'root', 'b1', 'passage', 'main');
  assert.equal(existing.length, 2);
  assert.equal(M.getLabel(s, existing[0].id), '1');
  assert.equal(M.getLabel(s, existing[1].id), '2');

  const third = M.addDoubt(s, {
    threadId: 'main',
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: 'b1', quote: 'deterministic integer' },
    question: 'Does the hash depend on the machine architecture?',
    mode: 'path_index',
    hold: false,
  });
  assert.equal(M.getLabel(s, third.id), '4');
  assert.equal(M.getDoubtsForBlock(s, 'root', 'b1', 'passage', 'main').length, 3);
});

test('sentence segmentation and multi-span highlight partitioning preserve full block text', () => {
  const text = 'First sentence here. Second sentence mentions modulo arithmetic. Third ends it!';
  const sents = M.splitSentences(text);
  assert.equal(sents.length, 3);
  assert.equal(sents.map((x) => x.text).join(''), text);

  const dA = { id: 'a', anchor: { quote: 'First sentence here.' } };
  const dB = { id: 'b', anchor: { quote: 'modulo arithmetic' } };
  const dC = { id: 'c', anchor: { quote: 'Second sentence mentions modulo arithmetic.' } };
  const segs = M.computeBlockSegments(text, [dA, dB, dC]);
  assert.equal(segs.map((x) => x.text).join(''), text);
  const overlap = segs.find((x) => x.text === 'modulo arithmetic');
  assert.ok(overlap);
  assert.equal(overlap.doubts.length, 2);
});

test('between-line anchor cuts Path at the checkpoint block', () => {
  const s = M.createInitialState();
  const d = M.addDoubt(s, {
    threadId: 'main',
    parentId: 'root',
    anchor: { kind: 'between', turnIndex: 0, blockId: 'b2', afterLead: 'Step 2: pick a slot.', quote: 'Up to Step 2' },
    question: 'Can I pause and check how steps 1 and 2 fit together?',
    mode: 'path',
    hold: false,
  });
  assert.equal(d.anchor.kind, 'between');
  assert.equal(s.lastAction.payload.anchorKind, 'between');
  assert.ok(s.lastAction.payload.pathItems[0].includes('up to after "Step 2: pick a slot."'));
});

test('held doubt builds its context at send time, picking up newer earlier doubts', () => {
  const s = M.createInitialState();
  assert.equal(M.getHeldDoubts(s, 'main').length, 1);

  const held = M.addDoubt(s, {
    threadId: 'main',
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: 'b4', quote: 'separate chaining' },
    question: 'When is open addressing faster than chaining?',
    mode: 'path_index',
    hold: true,
  });
  assert.equal(held.status, 'held');
  assert.equal(M.getHeldDoubts(s, 'main').length, 2);

  const sent = M.sendHeldDoubt(s, held.id, 'path_index');
  assert.equal(sent.status, 'answered');
  assert.ok(s.lastAction.payload.indexItems.length >= 2);
  assert.equal(M.getHeldDoubts(s, 'main').length, 1);
});

test('No context doubt sends zero Lesson context, stays nestable, and Delete removes it with stable numbering + Undo', () => {
  const s = M.createInitialState();
  const d = M.addDoubt(s, {
    threadId: 'main',
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: 'b2', quote: 'modulo arithmetic' },
    question: 'What is the difference between modulo and remainder in Python vs JS?',
    mode: 'none',
    hold: false,
  });
  assert.equal(M.getLabel(s, d.id), '4');
  assert.equal(d.turns[0].mode, 'none');
  assert.equal(s.lastAction.payload.pathItems.length, 0);
  assert.equal(s.lastAction.payload.indexItems.length, 0);
  assert.equal(s.lastAction.payload.includesAllAnswers, false);

  // Follow-ups and child doubts inside a No context doubt fall back to path_index so they can see the answer
  assert.equal(M.getInheritedMode(s, d.id, 0, true), 'path_index');
  assert.equal(M.getInheritedMode(s, d.id, 0, false), 'path_index');

  // Delete doubt 4 -> disappears from state & future Index, and next new doubt gets 5 (stable numbering!)
  const snap = M.deleteDoubt(s, d.id);
  assert.ok(snap);
  assert.equal(s.doubts[d.id], undefined);

  const nextDoubt = M.addDoubt(s, {
    threadId: 'main',
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: 'b5', quote: 'Resizing' },
    question: 'Why 75% load factor?',
    mode: 'path_index',
    hold: false,
  });
  assert.equal(M.getLabel(s, nextDoubt.id), '5');
  assert.equal(s.lastAction.payload.indexItems.some((x) => x.includes('modulo and remainder')), false);

  // Undo restores doubt 4 at label 4
  assert.equal(M.restoreDeletedDoubt(s, snap), true);
  assert.equal(M.getLabel(s, d.id), '4');
});

test('Cascade delete removes nested children, keeps branched Deep dives alive, keeps sibling labels stable, and supports Undo', () => {
  const s = M.createInitialState();
  assert.equal(M.getLabel(s, 'd1'), '1');
  assert.equal(M.getLabel(s, 'd1_1'), '1.1');
  assert.equal(M.getLabel(s, 'd2'), '2');

  const snap = M.deleteDoubt(s, 'd1');
  assert.equal(snap.nestedCount, 1);
  assert.equal(s.doubts.d1, undefined);
  assert.equal(s.doubts.d1_1, undefined);
  // Sibling 2 stays 2 (never renumbered to 1!)
  assert.equal(M.getLabel(s, 'd2'), '2');
  // Deep dive dd_1 stays alive with originDeleted marker
  assert.ok(s.threads.dd_1);
  assert.equal(s.threads.dd_1.branchOrigin.originDeleted, true);
  assert.ok(s.threads.dd_1.branchOrigin.label.includes('deleted'));

  // Undo restores d1, d1_1, and dd_1's original branchOrigin
  M.restoreDeletedDoubt(s, snap);
  assert.ok(s.doubts.d1);
  assert.ok(s.doubts.d1_1);
  assert.equal(s.threads.dd_1.branchOrigin.originDeleted, false);
  assert.equal(s.threads.dd_1.branchOrigin.label, '1.1');
});

test('Deep dive is a first-class thread and getLessonTree exposes full hierarchy', () => {
  const s = M.createInitialState();
  const dd = M.addDeepDive(s, {
    fromThreadId: 'main',
    fromNodeId: 'root',
    fromBlockId: 'b2',
    fromQuote: 'modulo arithmetic',
    question: 'Explain modular arithmetic for hash tables from scratch',
    mode: 'path_index',
  });

  const markersAtB2 = M.getDeepDivesAt(s, 'main', 'root', 'b2');
  assert.equal(markersAtB2.length, 1);
  assert.equal(markersAtB2[0].id, dd.id);

  const ddDoubt = M.addDoubt(s, {
    threadId: dd.id,
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: dd.turns[0].blocks[0].id, quote: 'Core idea' },
    question: 'How does this relate to power-of-two table sizes?',
    mode: 'path_index',
    hold: false,
  });
  assert.equal(M.getLabel(s, ddDoubt.id), '1');

  const tree = M.getLessonTree(s);
  assert.equal(tree.length, 3); // main + dd_1 + new dd
  assert.equal(tree[0].nodes[0].label, '1');
  assert.equal(tree[0].nodes[0].children[0].label, '1.1');
  assert.equal(tree[0].nodes[0].children[0].deepDivesHere.length, 1);
  assert.equal(tree[2].nodes[0].label, '1');
});
