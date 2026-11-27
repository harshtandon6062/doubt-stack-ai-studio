/* Pure state and Context Model engine for the "Where questions appear" prototype.
   Shared between the browser UI prototype and Node unit tests.
   Unified thread model: Main Lesson and every Deep dive are first-class Threads
   supporting sentence/selection anchors, multiple doubts, nesting, Follow-ups,
   between-line checkpoints, held doubts, and further Deep dives. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DSProtoModel = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MODES = ['path', 'path_index', 'full'];
  const BTW_MODES = ['none', 'path', 'path_index', 'full'];
  const MODE_LABEL = {
    none: 'No context',
    path: 'Path',
    path_index: 'Path + index',
    full: 'Full context',
  };
  const MODE_HINT = {
    none: 'Isolated side question. Sends only standing tutor rules (never added to Lesson tree).',
    path: 'Sends only the chain leading here (whole Turns, unclipped).',
    path_index: 'Sends the Path plus labels, Anchors, and questions of earlier doubts (no answers).',
    full: 'Sends every Turn and every doubt answer in this Lesson.',
  };

  /* Split a block of prose into sentence spans [{ text, start, end }] */
  function splitSentences(text) {
    const str = String(text || '');
    if (!str) return [];
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      const seg = new Intl.Segmenter('en', { granularity: 'sentence' });
      const out = [];
      for (const part of seg.segment(str)) {
        out.push({ text: part.segment, start: part.index, end: part.index + part.segment.length });
      }
      if (out.length) return out;
    }
    const out = [];
    const re = /[^.!?]+(?:[.!?]+["”')]*\s*|$)/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      if (!m[0]) break;
      out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
    }
    return out.length ? out : [{ text: str, start: 0, end: str.length }];
  }

  /* Partition a text string into non-overlapping segments marked by which passage doubts cover them.
     Handles multiple distinct quotes or overlapping quotes within the same paragraph cleanly. */
  function computeBlockSegments(text, passageDoubts) {
    const str = String(text || '');
    if (!str) return [];
    const list = Array.isArray(passageDoubts) ? passageDoubts : [];
    const ranges = [];
    for (const d of list) {
      const q = d && d.anchor && d.anchor.quote;
      if (!q) continue;
      const idx = str.indexOf(q);
      if (idx >= 0) {
        ranges.push({ start: idx, end: idx + q.length, doubt: d });
      }
    }
    if (!ranges.length) {
      return [{ text: str, start: 0, end: str.length, doubts: [] }];
    }

    const pts = new Set([0, str.length]);
    for (const r of ranges) {
      pts.add(r.start);
      pts.add(r.end);
    }
    const sorted = Array.from(pts).sort((a, b) => a - b);
    const segments = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (a >= b) continue;
      const covering = ranges.filter((r) => r.start <= a && r.end >= b).map((r) => r.doubt);
      segments.push({ text: str.slice(a, b), start: a, end: b, doubts: covering });
    }
    return segments;
  }

  function createInitialState() {
    let seqId = 100;
    const nextId = (prefix) => prefix + '_' + (++seqId);

    const mainThread = {
      id: 'main',
      kind: 'main',
      title: 'How does a hash table find things so fast?',
      branchOrigin: null,
      turns: [
        {
          id: 'mt_0',
          q: 'How does a hash table find things so fast?',
          mode: 'path_index',
          inheritedFrom: null,
          blocks: [
            {
              id: 'b0',
              text: 'A hash table keeps its items in an ordinary array, but it uses the key itself to compute which slot each item lives in. Instead of scanning the array from start to finish, a lookup jumps directly to that slot.',
            },
            {
              id: 'b1',
              lead: 'Step 1: hash the key.',
              text: 'A hash function turns any key, like the string "alice", into a deterministic integer such as 2,093,481. The same key always produces the same number, while similar keys like "alica" scatter to completely different numbers.',
            },
            {
              id: 'b2',
              lead: 'Step 2: pick a slot.',
              text: 'The table maps that integer into the array bounds using modulo arithmetic. With 16 slots, 2,093,481 mod 16 = 9, so "alice" is stored in slot 9.',
            },
            {
              id: 'b3',
              lead: 'Step 3: look it up later.',
              text: 'To find "alice" again, the table repeats both steps and lands directly on slot 9. That is why the average lookup takes O(1) time: the work does not grow with the number of items stored.',
            },
            {
              id: 'b4',
              lead: 'Collisions.',
              text: 'Two different keys can land in the same slot. Most tables either keep a short linked list in each slot (separate chaining) or probe forward for the next empty slot (open addressing).',
            },
            {
              id: 'b5',
              lead: 'Resizing.',
              text: 'When the load factor crosses a threshold—commonly 75% full—the table allocates a larger array and re-hashes every stored key. That occasional rebuild is amortized across many inserts, keeping inserts O(1) on average.',
            },
          ],
        },
      ],
    };

    const dd1Thread = {
      id: 'dd_1',
      kind: 'deep_dive',
      title: 'Bitwise shifts & fast arithmetic',
      branchOrigin: {
        threadId: 'main',
        nodeId: 'd1_1',
        blockId: 'd1_1_b1',
        label: '1.1',
        quote: '(h << 5) − h—one bitwise shift and one subtraction',
        carriedMode: 'full',
        carriedPathSummary: ['Main Turn 1', 'Doubt 1', 'Doubt 1.1'],
      },
      turns: [
        {
          id: 'dd1_t0',
          q: 'Give me a short lesson on how bitwise shifts like h << 5 actually work.',
          mode: 'full',
          inheritedFrom: 'full',
          blocks: [
            {
              id: 'dd1_b0',
              lead: 'Powers of two.',
              text: 'In binary, shifting every bit left by k places multiplies the number by 2^k—just like adding k zeros in base 10 multiplies by 10^k. Because CPUs move bits in a single clock cycle, shifts are among the cheapest instructions available.',
            },
            {
              id: 'dd1_b1',
              lead: 'Turning 31 × h into a shift.',
              text: 'So h << 5 means h × 32. Subtracting h once gives 31 × h without invoking a general multiply instruction, which is why older JVMs and compilers loved the constant 31.',
            },
            {
              id: 'dd1_b2',
              lead: 'Watch out for overflow.',
              text: 'Shifting bits past the top of a 32-bit integer drops the leftmost bits automatically. In polynomial hashing that wrap-around acts like a free modulo 2^32, keeping the running total bounded.',
            },
          ],
        },
      ],
    };

    const state = {
      lessonTitle: mainThread.title,
      threads: {
        main: mainThread,
        dd_1: dd1Thread,
      },
      threadOrder: ['main', 'dd_1'],
      /* Doubts live in a flat map; each doubt belongs to a threadId ('main' or a deep dive id).
         parentId is 'root' for top-level doubts in that thread, or another doubt id for nested doubts. */
      doubts: {
        d1: {
          id: 'd1',
          threadId: 'main',
          parentId: 'root',
          seq: 1,
          status: 'answered', // 'answered' | 'held'
          open: true,
          anchor: {
            kind: 'passage', // 'passage' | 'between'
            turnIndex: 0,
            blockId: 'b1',
            quote: 'A hash function turns any key, like the string "alice", into a deterministic integer such as 2,093,481.',
          },
          turns: [
            {
              q: 'How can a string turn into a number without losing information?',
              mode: 'path_index',
              inheritedMode: 'path_index',
              blocks: [
                {
                  id: 'd1_b0',
                  text: 'It folds each character code into a running total. A classic recipe starts at 0, multiplies the running total by 31, and adds the next character code.',
                },
                {
                  id: 'd1_b1',
                  text: 'So "ab" becomes (0 × 31 + 97) × 31 + 98 = 3,105. It actually does lose information—infinitely many strings map onto a fixed 32-bit or 64-bit integer—which is why collisions are inevitable.',
                },
              ],
            },
          ],
        },
        d2: {
          id: 'd2',
          threadId: 'main',
          parentId: 'root',
          seq: 2,
          status: 'answered',
          open: false,
          anchor: {
            kind: 'passage',
            turnIndex: 0,
            blockId: 'b1',
            quote: 'The same key always produces the same number, while similar keys like "alica" scatter to completely different numbers.',
          },
          turns: [
            {
              q: 'What makes similar keys scatter instead of landing next to each other?',
              mode: 'path_index',
              inheritedMode: 'path_index',
              blocks: [
                {
                  id: 'd2_b0',
                  text: 'Good hash functions aim for the avalanche effect: flipping even one bit in the input changes roughly half the bits in the output.',
                },
                {
                  id: 'd2_b1',
                  text: 'Modern non-cryptographic hashes like SipHash or MurmurHash mix bits with shifts, XORs, and odd prime multiplications so "alice" and "alica" never cluster.',
                },
              ],
            },
          ],
        },
        d1_1: {
          id: 'd1_1',
          threadId: 'main',
          parentId: 'd1',
          seq: 1,
          status: 'answered',
          open: true,
          anchor: {
            kind: 'passage',
            turnIndex: 0,
            blockId: 'd1_b0',
            quote: 'A classic recipe starts at 0, multiplies the running total by 31, and adds the next character code.',
          },
          turns: [
            {
              q: 'Why 31 specifically? Could it be 32 or 10?',
              mode: 'full',
              inheritedMode: 'path_index',
              blocks: [
                {
                  id: 'd1_1_b0',
                  text: '31 is odd and prime, so multiplying spreads each character across the bits instead of merely shifting them left. Multiplying by 32 is just a left shift by 5 bits, which pushes early characters straight off the end.',
                },
                {
                  id: 'd1_1_b1',
                  text: 'Compilers also turn 31 × h into (h << 5) − h—one bitwise shift and one subtraction—making it fast even without hardware multiplication.',
                },
              ],
            },
          ],
        },
        d3: {
          id: 'd3',
          threadId: 'main',
          parentId: 'root',
          seq: 3,
          status: 'held',
          open: false,
          createdAtTurnCount: 1,
          anchor: {
            kind: 'passage',
            turnIndex: 0,
            blockId: 'b3',
            quote: 'That is why the average lookup takes O(1) time: the work does not grow with the number of items stored.',
          },
          turns: [
            {
              q: 'Why only on average? When does a lookup slow down to O(n)?',
              mode: 'path_index',
              inheritedMode: 'path_index',
              blocks: [],
            },
          ],
        },
      },
      btwItems: [
        {
          id: 'btw_1',
          q: 'Quick reminder: what is the difference between modulo and remainder for negative numbers?',
          a: 'Remainder keeps the sign of the dividend (so -1 % 16 = -1 in JS/C), whereas mathematical modulo wraps into 0..15 (so -1 mod 16 = 15, like Python). Hash tables mask off the sign bit or add the table size so slot indexes stay non-negative.',
          mode: 'none',
          quote: null,
          offTree: true,
        },
      ],
      lastAction: {
        kind: 'init',
        summary: 'Loaded Hash Table Lesson with 2 doubts on Step 1, 1 nested Full-context doubt (1.1), 1 held doubt (3), 1 full-featured Deep dive thread, and 1 /btw.',
        payload: null,
      },
      _nextId: nextId,
    };

    return state;
  }

  function getThread(state, threadId) {
    return state.threads[threadId || 'main'] || state.threads.main;
  }

  function getThreads(state) {
    return state.threadOrder.map((id) => state.threads[id]).filter(Boolean);
  }

  function getDeepDives(state) {
    return getThreads(state).filter((t) => t.kind === 'deep_dive');
  }

  function getDeepDivesAt(state, threadId, nodeId, blockId) {
    const tid = threadId || 'main';
    const nid = nodeId || 'root';
    return getDeepDives(state).filter((t) => {
      const o = t.branchOrigin;
      if (!o) return false;
      if ((o.threadId || 'main') !== tid) return false;
      if ((o.nodeId || 'root') !== nid) return false;
      if (blockId && o.blockId !== blockId) return false;
      return true;
    });
  }

  function getLabel(state, nodeId, threadId) {
    if (!nodeId || nodeId === 'root') {
      if (threadId && threadId !== 'main' && state.threads[threadId]) {
        return state.threads[threadId].title;
      }
      return 'Main';
    }
    const parts = [];
    let cur = state.doubts[nodeId];
    while (cur) {
      parts.unshift(String(cur.seq));
      cur = cur.parentId && cur.parentId !== 'root' ? state.doubts[cur.parentId] : null;
    }
    return parts.join('.');
  }

  function getDepth(state, nodeId) {
    if (!nodeId || nodeId === 'root') return 0;
    let d = 0;
    let cur = state.doubts[nodeId];
    while (cur) {
      d++;
      cur = cur.parentId && cur.parentId !== 'root' ? state.doubts[cur.parentId] : null;
    }
    return d;
  }

  function getChildren(state, parentId, threadId) {
    const pid = parentId || 'root';
    const tid =
      pid !== 'root' && state.doubts[pid]
        ? state.doubts[pid].threadId || 'main'
        : threadId || 'main';
    return Object.values(state.doubts)
      .filter((d) => (d.threadId || 'main') === tid && d.parentId === pid)
      .sort((a, b) => a.seq - b.seq);
  }

  function getAncestorChain(state, nodeId) {
    const chain = [];
    let cur = nodeId && nodeId !== 'root' ? state.doubts[nodeId] : null;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentId && cur.parentId !== 'root' ? state.doubts[cur.parentId] : null;
    }
    return chain;
  }

  /* Compare dotted outline labels numerically: "1.2" < "1.10" < "2" */
  function compareLabels(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const x = pa[i] ?? 0;
      const y = pb[i] ?? 0;
      if (x !== y) return x - y;
    }
    return 0;
  }

  /* Mode inheritance per 06-context-model-in-a-lesson.md:
     - Main line defaults to 'path_index' (or previous main turn's mode)
     - A Deep dive thread defaults to its latest Turn mode (initialized from carriedMode)
     - A doubt inherits from its parent (parent doubt's latest turn mode, or thread turn's mode)
     - A Follow-up inherits from the doubt's previous turn mode */
  function getInheritedMode(state, parentId, turnIndex, isFollowUp, threadId) {
    if (isFollowUp && parentId && parentId !== 'root') {
      const d = state.doubts[parentId];
      if (d && d.turns.length) return d.turns[d.turns.length - 1].mode || 'path_index';
      return 'path_index';
    }
    if (!parentId || parentId === 'root') {
      const thr = getThread(state, threadId);
      const t = thr.turns[turnIndex ?? thr.turns.length - 1] || thr.turns[thr.turns.length - 1];
      return (t && t.mode) || (thr.branchOrigin && thr.branchOrigin.carriedMode) || 'path_index';
    }
    const parent = state.doubts[parentId];
    if (parent && parent.turns.length) {
      return parent.turns[parent.turns.length - 1].mode || 'path_index';
    }
    return 'path_index';
  }

  /* Compute the exact Context Payload sent to the tutor according to 06-context-model-in-a-lesson.md */
  function buildContextPayload(state, opts) {
    const { kind, parentId, anchor, mode, existingDoubtId, threadId } = opts;

    if (kind === 'btw' && (!mode || mode === 'none')) {
      return {
        kind: 'btw',
        mode: 'none',
        offTree: true,
        sent: ['Standing tutor rules only'],
        pathItems: [],
        indexItems: [],
        includesAllAnswers: false,
        note: 'Off-tree /btw — zero Lesson context sent; never added to Lesson tree or Index.',
        estimatedTokens: 180,
      };
    }

    const effectiveMode = MODES.includes(mode) ? mode : 'path_index';
    const targetParentId = parentId || 'root';
    const resolvedThreadId =
      existingDoubtId && state.doubts[existingDoubtId]
        ? state.doubts[existingDoubtId].threadId || 'main'
        : targetParentId !== 'root' && state.doubts[targetParentId]
          ? state.doubts[targetParentId].threadId || 'main'
          : threadId || 'main';

    const thr = getThread(state, resolvedThreadId);
    const ancestorChain = getAncestorChain(state, targetParentId);

    const topAnchor = ancestorChain.length ? ancestorChain[0].anchor : anchor;
    const turnCut = topAnchor && typeof topAnchor.turnIndex === 'number'
      ? Math.min(topAnchor.turnIndex, thr.turns.length - 1)
      : thr.turns.length - 1;

    const pathItems = [];
    if (thr.branchOrigin && thr.branchOrigin.carriedPathSummary) {
      for (const item of thr.branchOrigin.carriedPathSummary) {
        pathItems.push(item);
      }
    }

    const turnPrefix = thr.kind === 'deep_dive' ? `Deep dive "${thr.title}" Turn` : 'Main Turn';
    for (let i = 0; i <= turnCut; i++) {
      const t = thr.turns[i];
      if (!t) continue;
      if (i === turnCut && anchor && anchor.kind === 'between' && targetParentId === 'root') {
        pathItems.push(`${turnPrefix} ${i + 1} (up to after "${anchor.afterLead || anchor.blockId}")`);
      } else {
        pathItems.push(`${turnPrefix} ${i + 1} (whole Turn)`);
      }
    }
    for (const anc of ancestorChain) {
      pathItems.push(`Doubt ${getLabel(state, anc.id)} (${anc.turns.length} turn${anc.turns.length === 1 ? '' : 's'})`);
    }
    if (existingDoubtId && state.doubts[existingDoubtId]) {
      const d = state.doubts[existingDoubtId];
      pathItems.push(`Doubt ${getLabel(state, d.id)} (${d.turns.length} prior turn${d.turns.length === 1 ? '' : 's'})`);
    }

    const ownIds = new Set(ancestorChain.map((a) => a.id));
    if (existingDoubtId) ownIds.add(existingDoubtId);

    let currentLabel;
    if (existingDoubtId) {
      currentLabel = getLabel(state, existingDoubtId);
    } else if (kind === 'main' || kind === 'thread_turn') {
      currentLabel = '999999';
    } else {
      const kids = getChildren(state, targetParentId, resolvedThreadId);
      const nextSeq = kids.length ? kids[kids.length - 1].seq + 1 : 1;
      currentLabel = targetParentId === 'root' ? String(nextSeq) : getLabel(state, targetParentId) + '.' + nextSeq;
    }

    const threadAnswered = Object.values(state.doubts)
      .filter((d) => (d.threadId || 'main') === resolvedThreadId && d.status === 'answered')
      .map((d) => ({ id: d.id, label: getLabel(state, d.id), q: d.turns[0].q, quote: d.anchor.quote }))
      .sort((a, b) => compareLabels(a.label, b.label));

    const indexItems =
      effectiveMode === 'path_index'
        ? threadAnswered.filter((item) => !ownIds.has(item.id) && compareLabels(item.label, currentLabel) < 0)
        : [];

    const allAnsweredCount = Object.values(state.doubts).filter((d) => d.status === 'answered').length;
    const includesAllAnswers = effectiveMode === 'full';
    const baseTokens = pathItems.length * 620 + (anchor ? 120 : 0);
    const indexTokens = indexItems.length * 140;
    const fullExtraTokens = includesAllAnswers ? allAnsweredCount * 520 : 0;

    const isBtw = kind === 'btw';
    return {
      kind,
      threadId: resolvedThreadId,
      mode: effectiveMode,
      offTree: isBtw,
      pathItems,
      indexItems: indexItems.map((i) => `(${i.label}) ${i.q}`),
      includesAllAnswers,
      anchorKind: anchor ? anchor.kind : null,
      note: isBtw
        ? `Off-tree /btw (${MODE_LABEL[effectiveMode]}) — uses this context for a one-off answer only; never added to the Lesson tree or future Index.`
        : null,
      estimatedTokens: baseTokens + indexTokens + fullExtraTokens,
    };
  }

  function synthesizeAnswer(question, anchor, mode, kind) {
    const cleanQ = String(question || '').trim();
    if (kind === 'btw') {
      if (!mode || mode === 'none') {
        return `Off-tree /btw (No context): "${cleanQ}" is answered cleanly in isolation with only your standing tutor rules. Nothing is added to your Lesson tree or Index.`;
      }
      const quoteNote = anchor && anchor.quote ? ` about “${anchor.quote.slice(0, 68)}”` : '';
      return `Off-tree /btw (${MODE_LABEL[mode]})${quoteNote}: "${cleanQ}" uses the Lesson's ${MODE_LABEL[mode]} for this quick answer without creating a highlight, node, or Index entry in your Lesson tree.`;
    }
    if (kind === 'deep_dive' || kind === 'thread_turn') {
      return [
        {
          lead: 'Core idea.',
          text: `This thread carries your Path (${MODE_LABEL[mode]}) up to the branch point, then builds a full Lesson around "${cleanQ}". You can tap any sentence, highlight any phrase, pause at a checkpoint, or hold doubts right inside this thread.`,
        },
        {
          lead: 'Connecting back.',
          text: `Because this Deep dive works identically to the Main Lesson, you can follow it as far as you want—even branching another Deep dive from here—and jump straight back to your exact branch spot whenever you are ready.`,
        },
      ];
    }
    if (anchor && anchor.kind === 'between') {
      return [
        {
          text: `Looking at everything up to ${anchor.afterLead || 'this checkpoint'} (using ${MODE_LABEL[mode]}): "${cleanQ}" ties together the steps you have read so far without spoiling the sections still below.`,
        },
        {
          text: `Anchoring between blocks lets you pause and check the big picture before continuing down the Lesson.`,
        },
      ];
    }
    if (mode === 'full') {
      return [
        {
          text: `With Full context active, the tutor sees every main Turn and every answered doubt in this Lesson to answer "${cleanQ}".`,
        },
        {
          text: `Notice how this answer—and its folded chip—stay visibly marked as Full context so you never lose track of inherited Full context.`,
        },
      ];
    }
    return [
      {
        text: `Focused answer (${MODE_LABEL[mode]}) on "${anchor ? anchor.quote.slice(0, 72) : 'this passage'}": ${cleanQ} comes down to keeping the lookup path deterministic and cheap.`,
      },
      {
        text: `Because this doubt is pinned directly to your exact sentence or selection, you can fold it away or ask another separate doubt on the same line without losing your place.`,
      },
    ];
  }

  function addDoubt(state, { threadId, parentId, anchor, question, mode, hold }) {
    const q = String(question || '').trim();
    if (!q) return null;
    const pid = parentId || 'root';
    const tid = pid !== 'root' && state.doubts[pid] ? state.doubts[pid].threadId || 'main' : threadId || 'main';
    const kids = getChildren(state, pid, tid);
    const seq = kids.length ? kids[kids.length - 1].seq + 1 : 1;
    const inheritedMode = getInheritedMode(state, pid, anchor ? anchor.turnIndex : 0, false, tid);
    const chosenMode = MODES.includes(mode) ? mode : inheritedMode;
    const id = state._nextId('d');

    if (hold) {
      const doubt = {
        id,
        threadId: tid,
        parentId: pid,
        seq,
        status: 'held',
        open: false,
        anchor: Object.assign({}, anchor),
        turns: [{ q, mode: chosenMode, inheritedMode, blocks: [] }],
      };
      state.doubts[id] = doubt;
      state.lastAction = {
        kind: 'hold_doubt',
        summary: `Held doubt ${getLabel(state, id)} in ${tid === 'main' ? 'Main' : getThread(state, tid).title}. Context will be built when sent.`,
        payload: { kind: 'held', threadId: tid, mode: chosenMode, note: 'Not sent yet — context is built at send time.' },
      };
      return doubt;
    }

    const payload = buildContextPayload(state, { kind: 'doubt', threadId: tid, parentId: pid, anchor, mode: chosenMode });
    const blocksData = synthesizeAnswer(q, anchor, chosenMode, 'doubt');
    const doubt = {
      id,
      threadId: tid,
      parentId: pid,
      seq,
      status: 'answered',
      open: true,
      anchor: Object.assign({}, anchor),
      turns: [
        {
          q,
          mode: chosenMode,
          inheritedMode,
          blocks: blocksData.map((b, idx) => ({ id: `${id}_t0_b${idx}`, text: b.text })),
        },
      ],
    };
    state.doubts[id] = doubt;
    state.lastAction = {
      kind: 'ask_doubt',
      summary: `Asked doubt ${getLabel(state, id)} using ${MODE_LABEL[chosenMode]} (~${payload.estimatedTokens} tokens).`,
      payload,
    };
    return doubt;
  }

  function sendHeldDoubt(state, doubtId, overrideMode) {
    const d = state.doubts[doubtId];
    if (!d || d.status !== 'held') return null;
    const chosenMode = MODES.includes(overrideMode) ? overrideMode : d.turns[0].mode || 'path_index';
    const payload = buildContextPayload(state, {
      kind: 'doubt',
      threadId: d.threadId || 'main',
      parentId: d.parentId,
      anchor: d.anchor,
      mode: chosenMode,
      existingDoubtId: d.id,
    });
    const blocksData = synthesizeAnswer(d.turns[0].q, d.anchor, chosenMode, 'doubt');
    d.status = 'answered';
    d.open = true;
    d.turns[0].mode = chosenMode;
    d.turns[0].blocks = blocksData.map((b, idx) => ({ id: `${d.id}_t0_b${idx}`, text: b.text }));
    state.lastAction = {
      kind: 'send_held',
      summary: `Sent held doubt ${getLabel(state, d.id)} (context built now at send time: ${MODE_LABEL[chosenMode]}, ~${payload.estimatedTokens} tokens).`,
      payload,
    };
    return d;
  }

  function editHeldDoubt(state, doubtId, newQuestion, newMode) {
    const d = state.doubts[doubtId];
    if (!d || d.status !== 'held') return null;
    const q = String(newQuestion || '').trim();
    if (q) d.turns[0].q = q;
    if (MODES.includes(newMode)) d.turns[0].mode = newMode;
    state.lastAction = {
      kind: 'edit_held',
      summary: `Updated held doubt ${getLabel(state, d.id)}.`,
      payload: null,
    };
    return d;
  }

  function dropHeldDoubt(state, doubtId) {
    const d = state.doubts[doubtId];
    if (!d || d.status !== 'held') return false;
    const lbl = getLabel(state, d.id);
    delete state.doubts[doubtId];
    state.lastAction = {
      kind: 'drop_held',
      summary: `Dropped held doubt ${lbl}.`,
      payload: null,
    };
    return true;
  }

  function addFollowUp(state, doubtId, question, mode) {
    const d = state.doubts[doubtId];
    const q = String(question || '').trim();
    if (!d || !q) return null;
    const inheritedMode = getInheritedMode(state, doubtId, 0, true, d.threadId);
    const chosenMode = MODES.includes(mode) ? mode : inheritedMode;
    const payload = buildContextPayload(state, {
      kind: 'followup',
      threadId: d.threadId || 'main',
      parentId: d.parentId,
      anchor: d.anchor,
      mode: chosenMode,
      existingDoubtId: d.id,
    });
    const tIdx = d.turns.length;
    const blocksData = synthesizeAnswer(q, d.anchor, chosenMode, 'doubt');
    d.turns.push({
      q,
      mode: chosenMode,
      inheritedMode,
      blocks: blocksData.map((b, idx) => ({ id: `${d.id}_t${tIdx}_b${idx}`, text: b.text })),
    });
    d.open = true;
    state.lastAction = {
      kind: 'followup',
      summary: `Added Follow-up on doubt ${getLabel(state, d.id)} using ${MODE_LABEL[chosenMode]} (~${payload.estimatedTokens} tokens).`,
      payload,
    };
    return d;
  }

  function addDeepDive(state, { fromThreadId, fromNodeId, fromBlockId, fromQuote, question, mode }) {
    const q = String(question || '').trim();
    if (!q) return null;
    const pid = fromNodeId || 'root';
    const tid = pid !== 'root' && state.doubts[pid] ? state.doubts[pid].threadId || 'main' : fromThreadId || 'main';
    const sourceThread = getThread(state, tid);
    const inheritedMode = getInheritedMode(state, pid, sourceThread.turns.length - 1, false, tid);
    const chosenMode = MODES.includes(mode) ? mode : inheritedMode;
    const payload = buildContextPayload(state, {
      kind: 'deep_dive',
      threadId: tid,
      parentId: pid,
      anchor: { kind: 'passage', turnIndex: 0, blockId: fromBlockId || 'b0', quote: fromQuote || '' },
      mode: chosenMode,
    });
    const id = state._nextId('dd');
    const blocksData = synthesizeAnswer(q, null, chosenMode, 'deep_dive');
    const fromLabel = pid === 'root'
      ? (tid === 'main' ? 'Main' : sourceThread.title)
      : getLabel(state, pid);
    const dd = {
      id,
      kind: 'deep_dive',
      title: q.length > 44 ? q.slice(0, 43).trimEnd() + '…' : q,
      branchOrigin: {
        threadId: tid,
        nodeId: pid,
        blockId: fromBlockId || null,
        label: fromLabel,
        quote: fromQuote || sourceThread.title,
        carriedMode: chosenMode,
        carriedPathSummary: payload.pathItems,
      },
      turns: [
        {
          id: `${id}_t0`,
          q,
          mode: chosenMode,
          inheritedFrom: inheritedMode,
          blocks: blocksData.map((b, idx) => ({ id: `${id}_t0_b${idx}`, lead: b.lead, text: b.text })),
        },
      ],
    };
    state.threads[id] = dd;
    state.threadOrder.push(id);
    state.lastAction = {
      kind: 'deep_dive',
      summary: `Started Deep dive "${dd.title}" from ${fromLabel} carrying ${MODE_LABEL[chosenMode]} (~${payload.estimatedTokens} tokens).`,
      payload,
    };
    return dd;
  }

  function addThreadTurn(state, threadId, question, mode) {
    const thr = getThread(state, threadId);
    const q = String(question || '').trim();
    if (!thr || !q) return null;
    const inheritedMode = getInheritedMode(state, 'root', thr.turns.length - 1, false, thr.id);
    const chosenMode = MODES.includes(mode) ? mode : inheritedMode;
    const payload = buildContextPayload(state, {
      kind: 'thread_turn',
      threadId: thr.id,
      parentId: 'root',
      anchor: null,
      mode: chosenMode,
    });
    const tIdx = thr.turns.length;
    const blocksData = synthesizeAnswer(q, null, chosenMode, 'thread_turn');
    const turn = {
      id: `${thr.id}_t${tIdx}`,
      q,
      mode: chosenMode,
      inheritedFrom: inheritedMode,
      blocks: blocksData.map((b, idx) => ({ id: `${thr.id}_t${tIdx}_b${idx}`, lead: b.lead, text: b.text })),
    };
    thr.turns.push(turn);
    state.lastAction = {
      kind: 'thread_turn',
      summary: `Continued ${thr.kind === 'main' ? 'Main Lesson' : `Deep dive "${thr.title}"`} with Turn ${tIdx + 1} (${MODE_LABEL[chosenMode]}, ~${payload.estimatedTokens} tokens).`,
      payload,
    };
    return turn;
  }

  function addBtw(state, questionOrOpts) {
    const opts = typeof questionOrOpts === 'string'
      ? { question: questionOrOpts, mode: 'none' }
      : (questionOrOpts || {});
    const q = String(opts.question || '').trim();
    if (!q) return null;
    const chosenMode = BTW_MODES.includes(opts.mode) ? opts.mode : 'none';
    const anchor = chosenMode === 'none' ? null : (opts.anchor || null);
    const payload = buildContextPayload(state, {
      kind: 'btw',
      mode: chosenMode,
      threadId: opts.threadId || 'main',
      parentId: opts.parentId || 'root',
      anchor,
    });
    const item = {
      id: state._nextId('btw'),
      q,
      a: synthesizeAnswer(q, anchor, chosenMode, 'btw'),
      mode: chosenMode,
      quote: anchor && anchor.quote ? anchor.quote : null,
      threadId: chosenMode === 'none' ? null : (opts.threadId || 'main'),
      offTree: true,
    };
    state.btwItems.unshift(item);
    state.lastAction = {
      kind: 'btw',
      summary: chosenMode === 'none'
        ? `Asked off-tree /btw (No context · ~${payload.estimatedTokens} tokens).`
        : `Asked off-tree /btw with ${MODE_LABEL[chosenMode]} (~${payload.estimatedTokens} tokens; not added to Lesson tree or Index).`,
      payload,
    };
    return item;
  }

  function getDoubtsForBlock(state, parentId, blockId, kindFilter, threadId) {
    const pid = parentId || 'root';
    const tid = pid !== 'root' && state.doubts[pid] ? state.doubts[pid].threadId || 'main' : threadId || 'main';
    return Object.values(state.doubts)
      .filter((d) => {
        if ((d.threadId || 'main') !== tid) return false;
        if (d.parentId !== pid) return false;
        if (d.anchor.blockId !== blockId) return false;
        if (kindFilter && d.anchor.kind !== kindFilter) return false;
        return true;
      })
      .sort((a, b) => a.seq - b.seq);
  }

  function getHeldDoubts(state, threadId) {
    return Object.values(state.doubts)
      .filter((d) => d.status === 'held' && (!threadId || (d.threadId || 'main') === threadId))
      .sort((a, b) => compareLabels(getLabel(state, a.id), getLabel(state, b.id)));
  }

  function getAnsweredDoubts(state, threadId) {
    return Object.values(state.doubts)
      .filter((d) => d.status === 'answered' && (!threadId || (d.threadId || 'main') === threadId))
      .sort((a, b) => compareLabels(getLabel(state, a.id), getLabel(state, b.id)));
  }

  return {
    MODES,
    BTW_MODES,
    MODE_LABEL,
    MODE_HINT,
    splitSentences,
    computeBlockSegments,
    createInitialState,
    getThread,
    getThreads,
    getDeepDives,
    getDeepDivesAt,
    getLabel,
    getDepth,
    getChildren,
    getAncestorChain,
    compareLabels,
    getInheritedMode,
    buildContextPayload,
    addDoubt,
    sendHeldDoubt,
    editHeldDoubt,
    dropHeldDoubt,
    addFollowUp,
    addDeepDive,
    addThreadTurn,
    addBtw,
    getDoubtsForBlock,
    getHeldDoubts,
    getAnsweredDoubts,
  };
});
