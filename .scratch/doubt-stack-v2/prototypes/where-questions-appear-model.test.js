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

test('/btw defaults to No context and optionally takes Path / Path+index / Full without entering Lesson tree or Index', () => {
  const s = M.createInitialState();
  const initialDoubtCount = Object.keys(s.doubts).length;

  // Default: No context
  const isolated = M.addBtw(s, 'What does amortized mean in plain English?');
  assert.equal(isolated.mode, 'none');
  assert.equal(isolated.offTree, true);
  assert.equal(s.lastAction.payload.pathItems.length, 0);
  assert.equal(s.lastAction.payload.indexItems.length, 0);
  assert.equal(s.lastAction.payload.includesAllAnswers, false);

  // Off-tree /btw with Path + selected quote
  const withPath = M.addBtw(s, {
    question: 'What does modulo arithmetic mean here?',
    mode: 'path',
    threadId: 'main',
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: 'b2', quote: 'modulo arithmetic' },
  });
  assert.equal(withPath.mode, 'path');
  assert.equal(withPath.quote, 'modulo arithmetic');
  assert.equal(s.lastAction.payload.offTree, true);
  assert.ok(s.lastAction.payload.pathItems.length >= 1);
  assert.equal(s.lastAction.payload.indexItems.length, 0);

  // Off-tree /btw with Full context
  const withFull = M.addBtw(s, {
    question: 'Quick sanity check: are collisions always possible?',
    mode: 'full',
    threadId: 'main',
    parentId: 'root',
  });
  assert.equal(withFull.mode, 'full');
  assert.equal(s.lastAction.payload.includesAllAnswers, true);

  // Verify none of the /btw calls entered state.doubts or polluted future Index
  assert.equal(Object.keys(s.doubts).length, initialDoubtCount);
  const futurePayload = M.buildContextPayload(s, {
    kind: 'doubt',
    threadId: 'main',
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: 'b5', quote: 'Resizing' },
    mode: 'path_index',
  });
  assert.equal(futurePayload.indexItems.some((x) => x.includes('modulo arithmetic') || x.includes('sanity check')), false);
});

test('Deep dive is a first-class thread: branch from clean block, persist origin marker, ask doubts & nest inside it', () => {
  const s = M.createInitialState();
  const dd = M.addDeepDive(s, {
    fromThreadId: 'main',
    fromNodeId: 'root',
    fromBlockId: 'b2',
    fromQuote: 'modulo arithmetic',
    question: 'Explain modular arithmetic for hash tables from scratch',
    mode: 'path_index',
  });

  // Persistent branch marker discoverable at exact origin block
  const markersAtB2 = M.getDeepDivesAt(s, 'main', 'root', 'b2');
  assert.equal(markersAtB2.length, 1);
  assert.equal(markersAtB2[0].id, dd.id);
  assert.equal(dd.branchOrigin.label, 'Main');

  // Deep dive supports its own doubts, held doubts, nested doubts, and further Turns
  const ddDoubt = M.addDoubt(s, {
    threadId: dd.id,
    parentId: 'root',
    anchor: { kind: 'passage', turnIndex: 0, blockId: dd.turns[0].blocks[0].id, quote: 'Core idea' },
    question: 'How does this relate to power-of-two table sizes?',
    mode: 'path_index',
    hold: false,
  });
  assert.equal(ddDoubt.threadId, dd.id);
  assert.equal(M.getLabel(s, ddDoubt.id), '1');
  assert.ok(s.lastAction.payload.pathItems.some((p) => p.includes(dd.title)));

  // Nest a doubt inside the Deep dive's doubt
  const nestedInDD = M.addDoubt(s, {
    threadId: dd.id,
    parentId: ddDoubt.id,
    anchor: { kind: 'passage', turnIndex: 0, blockId: ddDoubt.turns[0].blocks[0].id, quote: 'deterministic' },
    question: 'Why does power-of-two let us use bitmasks?',
    mode: 'path_index',
    hold: false,
  });
  assert.equal(nestedInDD.threadId, dd.id);
  assert.equal(M.getLabel(s, nestedInDD.id), '1.1');

  // Continue Deep dive with Turn 2
  M.addThreadTurn(s, dd.id, 'Give me a worked example with 16 slots.', 'path_index');
  assert.equal(dd.turns.length, 2);

  // Branch a Deep dive from INSIDE a Deep dive!
  const subDD = M.addDeepDive(s, {
    fromThreadId: dd.id,
    fromNodeId: 'root',
    fromBlockId: dd.turns[0].blocks[0].id,
    fromQuote: 'builds a full Lesson',
    question: 'Sub-branch on bitmasking',
    mode: 'path_index',
  });
  assert.equal(M.getDeepDivesAt(s, dd.id, 'root', dd.turns[0].blocks[0].id).length, 1);
  assert.equal(subDD.branchOrigin.threadId, dd.id);
});
