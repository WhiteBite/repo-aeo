import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateHero, validateSlot } from '../src/util/slot-validate.js';
import { audit } from '../src/audit/index.js';
import { makeRepo, removeRepo } from './helpers.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CHECK_SLOT = join(ROOT, 'skills', 'repo-discoverability', 'scripts', 'check-slot.mjs');
const RENDER_DEMO = join(ROOT, 'skills', 'repo-discoverability', 'scripts', 'render-demo.mjs');
const DEMO = join(ROOT, 'demo', 'rdk-audit.json');
const HERO_DEMO = join(ROOT, 'demo', 'rdk-hero.json');

function fromCommand(cmd, extra = []) {
  const result = spawnSync(process.execPath, [RENDER_DEMO, '--from-command', cmd, ...extra], { encoding: 'utf8' });
  return { status: result.status, blocks: JSON.parse(result.stdout), stderr: result.stderr || '' };
}

function checkSlotExit(files) {
  try {
    execFileSync(process.execPath, [CHECK_SLOT, ...files], { stdio: 'pipe' });
    return 0;
  } catch (error) {
    return error.status;
  }
}

function checkSlotResult(files) {
  const result = spawnSync(process.execPath, [CHECK_SLOT, ...files], { encoding: 'utf8' });
  return { status: result.status, stderr: result.stderr || '' };
}

function withTempSlot(slot, run) {
  const dir = mkdtempSync(join(tmpdir(), 'rdk-slot-'));
  const file = join(dir, 'slot.json');
  writeFileSync(file, JSON.stringify(slot));
  try {
    return run(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('check-slot.mjs accepts the committed demo slot JSON', () => {
  assert.equal(checkSlotExit([DEMO]), 0);
});

test('check-slot.mjs rejects a slot without a takeaway', () => {
  const exit = withTempSlot({ theme: 'shell', before: { blocks: [] }, after: { blocks: [] } }, (file) => checkSlotExit([file]));
  assert.equal(exit, 1);
});

test('check-slot.mjs rejects a panel with six blocks', () => {
  const blocks = Array.from({ length: 6 }, (_, index) => ({ type: 'prose', text: `line ${index}` }));
  const exit = withTempSlot({ theme: 'shell', takeaway: 'ok', before: { blocks }, after: { blocks: [] } }, (file) => checkSlotExit([file]));
  assert.equal(exit, 1);
});

test('validateSlot accepts a minimal valid slot', () => {
  const { errors } = validateSlot({ theme: 'shell', takeaway: 'ok', before: { blocks: [] }, after: { blocks: [] } });
  assert.deepEqual(errors, []);
});

test('validateSlot flags an unknown theme, a missing takeaway and a long line', () => {
  const { errors } = validateSlot({
    theme: 'vim',
    before: { blocks: [{ type: 'prose', text: 'x'.repeat(51) }] },
    after: { blocks: [] },
  });
  assert.ok(errors.some((error) => /theme/.test(error)), 'expected a theme error');
  assert.ok(errors.some((error) => /takeaway/.test(error)), 'expected a takeaway error');
  assert.ok(errors.some((error) => /37/.test(error)), 'expected a line-length error');
});

test('validateSlot warns on an absent surface and an unknown block type', () => {
  const { errors, warnings } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { blocks: [{ type: 'sparkle', text: 'hi' }] },
    after: { blocks: [] },
  });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((warning) => /surface absent/.test(warning)), 'expected a surface warning');
  assert.ok(warnings.some((warning) => /unknown block type/.test(warning)), 'expected an unknown-block warning');
});

test('validateSlot rejects a schema key that is not 4', () => {
  const { errors } = validateSlot({ schema: 3, theme: 'shell', takeaway: 'ok', before: { blocks: [] }, after: { blocks: [] } });
  assert.ok(errors.some((error) => /schema/.test(error)), 'expected a schema error');
});

test('check-slot.mjs accepts a shots panel with a shot and annotations', () => {
  const slot = {
    theme: 'shell',
    takeaway: 'ok',
    before: {
      surface: 'shots',
      shot: 'data:image/png;base64,AAAA',
      shotCaption: 'before',
      annotations: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.1, label: 'gap', dim: true }],
    },
    after: { surface: 'shots', shot: 'data:image/png;base64,BBBB', annotations: [{ x: 0.4, y: 0.5, w: 0.2, h: 0.2, color: 'green' }] },
  };
  const exit = withTempSlot(slot, (file) => checkSlotExit([file]));
  assert.equal(exit, 0);
});

test('check-slot.mjs rejects a shots panel without a shot', () => {
  const slot = { theme: 'shell', takeaway: 'ok', before: { surface: 'shots' }, after: { blocks: [] } };
  const exit = withTempSlot(slot, (file) => checkSlotExit([file]));
  assert.equal(exit, 1);
});

test('validateSlot warns on blocks placed on a shots panel', () => {
  const { errors, warnings } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { surface: 'shots', shot: 'data:image/png;base64,AAAA', blocks: [{ type: 'prose', text: 'hi' }] },
    after: { blocks: [] },
  });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((warning) => /shots panel/.test(warning)), 'expected a shots-blocks warning');
});

test('validateSlot warns on a steps block with more than eight entries', () => {
  const steps = Array.from({ length: 10 }, (_, index) => ({ text: `step ${index}`, state: 'ok' }));
  const { errors, warnings } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { blocks: [{ type: 'steps', steps }] },
    after: { blocks: [] },
  });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((warning) => /steps/.test(warning)), 'expected a steps warning');
});

test('check-slot.mjs exits 0 with a warning for a ten-step block', () => {
  const steps = Array.from({ length: 10 }, (_, index) => ({ text: `step ${index}`, state: 'ok' }));
  const slot = { theme: 'shell', takeaway: 'ok', before: { blocks: [{ type: 'steps', steps }] }, after: { blocks: [] } };
  const result = withTempSlot(slot, (file) => checkSlotResult([file]));
  assert.equal(result.status, 0);
  assert.match(result.stderr, /steps/);
});

test('validateSlot rejects an unknown surface', () => {
  const { errors } = validateSlot({ theme: 'shell', takeaway: 'ok', before: { surface: 'canvas', blocks: [] }, after: { blocks: [] } });
  assert.ok(errors.some((error) => /surface/.test(error)), 'expected a surface error');
});

test('validateSlot accepts a single surface with 12 blocks and an 80-char line', () => {
  const blocks = Array.from({ length: 12 }, (_, index) => ({ type: 'prose', text: `line ${index}` }));
  blocks[0] = { type: 'prose', text: 'x'.repeat(80) };
  const { errors } = validateSlot({ theme: 'shell', takeaway: 'ok', before: { surface: 'single', blocks }, after: { blocks: [] } });
  assert.deepEqual(errors, []);
});

test('validateSlot rejects a single surface with 13 blocks', () => {
  const blocks = Array.from({ length: 13 }, (_, index) => ({ type: 'prose', text: `line ${index}` }));
  const { errors } = validateSlot({ theme: 'shell', takeaway: 'ok', before: { surface: 'single', blocks }, after: { blocks: [] } });
  assert.ok(errors.some((error) => /12/.test(error)), 'expected a 12-block limit error');
});

test('validateSlot rejects an 81-char line on a single surface', () => {
  const { errors } = validateSlot({ theme: 'shell', takeaway: 'ok', before: { surface: 'single', blocks: [{ type: 'prose', text: 'x'.repeat(81) }] }, after: { blocks: [] } });
  assert.ok(errors.some((error) => /80/.test(error)), 'expected an 80-char limit error');
});

test('validateSlot rejects a single surface with no blocks', () => {
  const { errors } = validateSlot({ theme: 'shell', takeaway: 'ok', before: { surface: 'single', blocks: [] }, after: { blocks: [] } });
  assert.ok(errors.some((error) => /single surface requires/.test(error)), 'expected an empty-blocks error');
});

test('validateSlot accepts palette light and rejects an unknown palette', () => {
  const base = { theme: 'shell', takeaway: 'ok', before: { blocks: [] }, after: { blocks: [] } };
  assert.deepEqual(validateSlot({ ...base, palette: 'light' }).errors, []);
  assert.deepEqual(validateSlot({ ...base, palette: 'dark' }).errors, []);
  const { errors } = validateSlot({ ...base, palette: 'neon' });
  assert.ok(errors.some((error) => /palette/.test(error)), 'expected a palette error');
});

test('validateSlot warns on a delay below the 0.02s GIF floor and passes 0.03 clean', () => {
  const base = { theme: 'shell', takeaway: 'ok', before: { blocks: [] }, after: { blocks: [] } };
  const { errors, warnings } = validateSlot({ ...base, delay: 0.01 });
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((warning) => /0\.02|floor|clamp/.test(warning)), 'expected a delay-floor warning');
  const clean = validateSlot({ ...base, delay: 0.03 });
  assert.ok(!clean.warnings.some((warning) => /delay/.test(warning)), 'expected no delay warning for 0.03');
});

test('render-demo --from-command prints the tool block, both output lines and an exit-0 done block', () => {
  const { status, blocks } = fromCommand(`node -e "console.log('hello'); console.error('warn line'); process.exit(0)"`);
  assert.equal(status, 0);
  assert.equal(blocks[0].type, 'tool');
  assert.equal(blocks[0].kind, 'call');
  const texts = blocks.map((block) => block.text);
  assert.ok(texts.includes('hello'), 'expected the stdout line');
  assert.ok(texts.includes('warn line'), 'expected the stderr line');
  const last = blocks[blocks.length - 1];
  assert.equal(last.type, 'done');
  assert.equal(last.text, 'exit 0');
});

test('render-demo --from-command reports a non-zero exit as a status block', () => {
  const { status, blocks } = fromCommand(`node -e "process.exit(3)"`);
  assert.equal(status, 0);
  const last = blocks[blocks.length - 1];
  assert.equal(last.type, 'status');
  assert.equal(last.text, 'exit 3');
});

test('render-demo --from-command truncates an output line to 37 chars', () => {
  const { blocks } = fromCommand(`node -e "console.log('x'.repeat(80))"`);
  const line = blocks.find((block) => block.type === 'status' && block.text.startsWith('x'));
  assert.ok(line, 'expected the long output line');
  assert.ok(line.text.length <= 37, `expected <=37 chars, got ${line.text.length}`);
});

test('render-demo --from-command collapses earlier lines into one omitted status block', () => {
  const { blocks } = fromCommand(`node -e "for(let i=1;i<=12;i++)console.log('line '+i)"`, ['--max-lines', '5']);
  const omitted = blocks.find((block) => /earlier lines omitted/.test(block.text));
  assert.ok(omitted, 'expected an omitted-lines status block');
  assert.equal(omitted.text, '... 7 earlier lines omitted');
  assert.equal(blocks.filter((block) => /^line \d+$/.test(block.text)).length, 5);
});

function withTempFrames(frames, run) {
  const dir = mkdtempSync(join(tmpdir(), 'rdk-frames-'));
  const file = join(dir, 'demo.frames.json');
  writeFileSync(file, JSON.stringify(frames));
  try {
    return run(file, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('render-demo --frames prepares each frame into the out-dir', () => {
  const frame = (text) => ({ theme: 'shell', takeaway: 'ok', before: { blocks: [{ type: 'prose', text }] }, after: { blocks: [] } });
  withTempFrames([frame('beat one'), frame('beat two')], (file, dir) => {
    const out = join(dir, 'out');
    const result = spawnSync(process.execPath, [RENDER_DEMO, '--frames', file, '--out-dir', out], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.ok(existsSync(join(out, 'frame-00.json')), 'expected frame-00.json');
    assert.ok(existsSync(join(out, 'frame-01.json')), 'expected frame-01.json');
    const first = JSON.parse(readFileSync(join(out, 'frame-00.json'), 'utf8'));
    assert.equal(first.theme, 'shell');
    assert.equal(first.before.blocks[0].text, 'beat one');
  });
});

test('render-demo --frames writes list.txt with per-frame durations and the end hold', () => {
  const frame = (text, delay) => ({ theme: 'shell', takeaway: 'ok', delay, before: { blocks: [{ type: 'prose', text }] }, after: { blocks: [] } });
  withTempFrames([frame('beat one', 0.5), frame('beat two', 0.1)], (file, dir) => {
    const out = join(dir, 'out');
    const result = spawnSync(process.execPath, [RENDER_DEMO, '--frames', file, '--out-dir', out], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    const list = readFileSync(join(out, 'list.txt'), 'utf8');
    assert.match(list, /^duration 0\.5$/m);
    assert.match(list, /^duration 0\.1$/m);
    assert.match(list, /file 'frame-01\.png'\nduration 3\.0/);
  });
});

test('check-slot.mjs validates a frames array element by element', () => {
  const good = { theme: 'shell', takeaway: 'ok', before: { blocks: [] }, after: { blocks: [] } };
  const bad = { theme: 'shell', before: { blocks: [] }, after: { blocks: [] } };
  withTempFrames([good, good], (file) => {
    assert.equal(checkSlotExit([file]), 0);
  });
  withTempFrames([good, bad], (file) => {
    const result = checkSlotResult([file]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /\[1\]/);
  });
});

test('render-demo --frames rejects a non-array frames file', () => {
  withTempFrames({ theme: 'shell' }, (file, dir) => {
    const result = spawnSync(process.execPath, [RENDER_DEMO, '--frames', file, '--out-dir', join(dir, 'out')], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /non-empty array/);
  });
});

test('validateSlot accepts a gate block with a title and lines', () => {
  const { errors } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { surface: 'single', blocks: [{ type: 'gate', title: 'DEJAVU GATE - call aborted', lines: ['CORRECTION: use --environment, not --env'] }] },
    after: { blocks: [] },
  });
  assert.deepEqual(errors, []);
});

test('validateSlot rejects a gate block without a title', () => {
  const { errors } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { surface: 'single', blocks: [{ type: 'gate', lines: ['x'] }] },
    after: { blocks: [] },
  });
  assert.ok(errors.some((error) => /gate block requires a non-empty title/.test(error)), 'expected a gate title error');
});

test('validateSlot rejects a gate block without a lines array', () => {
  const { errors } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { surface: 'single', blocks: [{ type: 'gate', title: 'gate' }] },
    after: { blocks: [] },
  });
  assert.ok(errors.some((error) => /gate block requires a lines array/.test(error)), 'expected a gate lines error');
});

test('validateSlot accepts a divider block with text', () => {
  const { errors } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { surface: 'single', blocks: [{ type: 'divider', text: 'session 2' }] },
    after: { blocks: [] },
  });
  assert.deepEqual(errors, []);
});

test('validateSlot rejects a divider block without text', () => {
  const { errors } = validateSlot({
    theme: 'shell',
    takeaway: 'ok',
    before: { surface: 'single', blocks: [{ type: 'divider' }] },
    after: { blocks: [] },
  });
  assert.ok(errors.some((error) => /divider block requires a non-empty text/.test(error)), 'expected a divider text error');
});

test('validateSlot accepts a hud with every tone and an absent hud', () => {
  const base = { theme: 'shell', takeaway: 'ok', before: { blocks: [] }, after: { blocks: [] } };
  for (const tone of ['muted', 'learn', 'block', 'heal']) {
    assert.deepEqual(validateSlot({ ...base, hud: { text: 'counting: failure 1/3', tone } }).errors, []);
  }
  assert.deepEqual(validateSlot(base).errors, []);
});

test('validateSlot rejects a hud with empty text and an unknown tone', () => {
  const base = { theme: 'shell', takeaway: 'ok', before: { blocks: [] }, after: { blocks: [] } };
  const { errors } = validateSlot({ ...base, hud: { text: '  ', tone: 'glow' } });
  assert.ok(errors.some((error) => /hud\.text/.test(error)), 'expected a hud text error');
  assert.ok(errors.some((error) => /hud\.tone/.test(error)), 'expected a hud tone error');
});

test('check-slot.mjs accepts a frames file using hud, gate and divider', () => {
  const frame = {
    theme: 'opencode',
    takeaway: 'ok',
    hud: { text: 'gate blocking - intercepts repeats', tone: 'block' },
    before: {
      surface: 'single',
      blocks: [
        { type: 'divider', text: 'session 2' },
        { type: 'gate', title: 'DEJAVU GATE - call aborted', lines: ['CORRECTION: use --environment, not --env', 'EVIDENCE: 3 failures across 2 sessions'] },
      ],
    },
    after: { blocks: [] },
  };
  withTempFrames([frame], (file) => {
    assert.equal(checkSlotExit([file]), 0);
  });
});

function heroDoc(overrides = {}) {
  return { kind: 'hero', title: 'Make your repo findable', subtitle: 'Audit and fix repo discoverability', palette: 'dark', ...overrides };
}

test('validateHero accepts a valid hero document', () => {
  const doc = heroDoc({
    eyebrow: 'DISCOVERABILITY KIT',
    meta: 'npm · cli',
    mode: 'split',
    motif: 'none',
    accent: '#FF7458',
    cards: [{ heading: 'Audit', body: '49 checks, 6 axes, 0 runtime deps', rotate: 1, tone: 'accent2' }],
  });
  const { errors } = validateHero(doc);
  assert.deepEqual(errors, []);
});

function railDoc(overrides = {}) {
  return heroDoc({
    mode: 'rail',
    title: 'Remind first, block on repeat',
    subtitle: 'Tool-call failures that recur across sessions become enforced gates',
    accentWord: 'block',
    steps: [
      { label: 'SESSION 1', count: '×2', unit: 'failed calls', note: 'no gate yet' },
      { label: 'SESSION 2', count: '×3', unit: 'same calls', note: 'reminder fired' },
      { label: 'GATE FIRED' },
    ],
    artifact: [
      { title: '[dejavu] REMINDER', lines: ['CORRECTION: use --environment, not --env'] },
      { title: '[dejavu] BLOCKED', lines: ['the reminder was ignored once this session'] },
    ],
    ...overrides,
  });
}

test('validateHero accepts a rail document with three steps and two artifact messages', () => {
  const { errors, warnings } = validateHero(railDoc());
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test('validateHero accepts a rail whose steps carry the repeated call excerpt', () => {
  const call = 'rdk audit --env prod';
  const steps = railDoc().steps.map((step) => ({ ...step, call }));
  const { errors, warnings } = validateHero(railDoc({ steps }));
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test('validateHero rejects a rail step whose call is over 50 chars', () => {
  const steps = railDoc().steps.map((step) => ({ ...step, call: 'x'.repeat(51) }));
  const { errors } = validateHero(railDoc({ steps }));
  assert.ok(errors.some((error) => /call/.test(error) && /50/.test(error)), 'expected a call length error');
});

test('validateHero accepts a rail document without any call field', () => {
  const steps = railDoc().steps.map(({ call, ...rest }) => rest);
  const { errors, warnings } = validateHero(railDoc({ steps }));
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test('validateHero rejects a rail without steps, with one step, or with an oversized artifact line', () => {
  assert.ok(validateHero(railDoc({ steps: undefined })).errors.some((error) => /rail mode requires 2 or 3 steps/.test(error)));
  assert.ok(validateHero(railDoc({ steps: [{ label: 'ONLY' }] })).errors.some((error) => /the rail takes 2 or 3/.test(error)));
  const longLine = 'x'.repeat(45);
  const tooWide = validateHero(railDoc({ artifact: [{ title: 'GATE', lines: [longLine] }] }));
  assert.ok(tooWide.errors.some((error) => /the gate card fits 44/.test(error)));
});

test('validateHero warns when steps or artifact appear outside rail mode', () => {
  const { warnings } = validateHero(heroDoc({ mode: 'split', steps: railDoc().steps, artifact: railDoc().artifact }));
  assert.ok(warnings.some((warning) => /ignores steps/.test(warning)));
  assert.ok(warnings.some((warning) => /ignores artifact/.test(warning)));
});

function diffDoc(overrides = {}) {
  return heroDoc({
    mode: 'diff',
    title: 'Block AI slop before it lands',
    subtitle: 'One deterministic policy enforced at write, commit and CI time',
    before: {
      label: 'BLOCKED',
      title: 'multi-line-comment',
      lines: ['// Auth flips re-run the guard chain via refreshListenable on the SAME'],
      note: 'x3 identical lines',
    },
    after: {
      label: 'GATE SAYS',
      title: 'one line of WHY',
      lines: ['compress to one line of WHY', 'keep the invariant/constraint'],
      tone: 'warn',
    },
    verdict: { title: 'slop-gate: multi-line-comment [error]', lines: ['at app_router.dart'] },
    ...overrides,
  });
}

function reportDoc(overrides = {}) {
  return heroDoc({
    mode: 'report',
    title: 'Make your repo findable by agents',
    subtitle: 'Audit, fix and gate the metadata that decides whether agents recommend your repo',
    score: { label: 'discoverability', before: 58, after: 83, beforeGrade: 'D', afterGrade: 'B' },
    axes: [
      { label: 'README primitives', before: 33, after: 78 },
      { label: 'Agent readiness', before: 60, after: 100 },
      { label: 'npm readiness', before: 40, after: 55 },
    ],
    verdict: { title: 'rdk fix --apply', lines: ['18 files written', 'checks 26/48 → 39/48'] },
    ...overrides,
  });
}

test('validateHero accepts diff and report documents', () => {
  assert.deepEqual(validateHero(diffDoc()).errors, []);
  assert.deepEqual(validateHero(diffDoc()).warnings, []);
  assert.deepEqual(validateHero(reportDoc()).errors, []);
  assert.deepEqual(validateHero(reportDoc()).warnings, []);
});

test('validateHero rejects an incomplete diff and an oversized panel line', () => {
  assert.ok(validateHero(diffDoc({ after: undefined })).errors.some((error) => /requires an after panel/.test(error)));
  const longLine = { ...diffDoc().before, lines: ['x'.repeat(73)] };
  assert.ok(validateHero(diffDoc({ before: longLine })).errors.some((error) => /fits 72/.test(error)));
});

test('validateHero rejects an incomplete report, an out-of-range score and too many axes', () => {
  assert.ok(validateHero(reportDoc({ axes: undefined })).errors.some((error) => /requires 2 to 6 axes/.test(error)));
  assert.ok(validateHero(reportDoc({ score: { before: 58, after: 101 } })).errors.some((error) => /score.after/.test(error)));
  const manyAxes = Array.from({ length: 7 }, (_, i) => ({ label: `axis ${i}`, before: 10, after: 20 }));
  assert.ok(validateHero(reportDoc({ axes: manyAxes })).errors.some((error) => /2 to 6/.test(error)));
});

test('validateHero warns when diff or report fields appear outside their mode', () => {
  const diffOutside = validateHero(heroDoc({ mode: 'split', before: diffDoc().before, after: diffDoc().after, verdict: diffDoc().verdict }));
  assert.ok(diffOutside.warnings.some((warning) => /ignores before\/after/.test(warning)));
  assert.ok(diffOutside.warnings.some((warning) => /ignores verdict/.test(warning)));
  const reportOutside = validateHero(heroDoc({ mode: 'split', score: reportDoc().score, axes: reportDoc().axes }));
  assert.ok(reportOutside.warnings.some((warning) => /ignores score\/axes/.test(warning)));
});

test('validateHero warns when accentWord is not present in the title', () => {
  const { errors, warnings } = validateHero(heroDoc({ accentWord: 'invisible' }));
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((warning) => /does not appear in title/.test(warning)));
});

test('validateHero rejects a missing title, a long subtitle, five cards, a big rotate, a bad accent and an unknown mode', () => {
  const doc = (overrides) => validateHero(heroDoc(overrides)).errors;
  assert.ok(doc({ title: undefined }).some((error) => /title/.test(error)), 'expected a title error');
  assert.ok(doc({ subtitle: 'x'.repeat(91) }).some((error) => /subtitle/.test(error)), 'expected a subtitle error');
  const fiveCards = Array.from({ length: 5 }, () => ({ heading: 'h', body: 'b' }));
  assert.ok(doc({ cards: fiveCards }).some((error) => /4/.test(error)), 'expected a card-limit error');
  assert.ok(doc({ cards: [{ heading: 'h', body: 'b', rotate: 9 }] }).some((error) => /rotate/.test(error)), 'expected a rotate error');
  assert.ok(doc({ accent: 'abc' }).some((error) => /accent/.test(error)), 'expected an accent error');
  assert.ok(doc({ mode: 'mesh' }).some((error) => /mode/.test(error) && /split\|copy-only/.test(error)), 'expected a mode error');
});

test('validateHero warns on copy-only mode with cards and on a lowercase eyebrow', () => {
  const withCards = validateHero(heroDoc({ mode: 'copy-only', cards: [{ heading: 'h', body: 'b' }] }));
  assert.deepEqual(withCards.errors, []);
  assert.ok(withCards.warnings.some((warning) => /ignored/.test(warning)), 'expected an ignored-cards warning');
  const withLower = validateHero(heroDoc({ eyebrow: 'Discoverability Kit' }));
  assert.ok(withLower.warnings.some((warning) => /lowercase/.test(warning)), 'expected a lowercase-eyebrow warning');
});

test('validateHero accepts strip and wall modes with 3 cards', () => {
  const cards = [
    { heading: 'Audit', body: '49 checks, 6 axes, 0 runtime deps' },
    { heading: 'Fix', body: 'Idempotent autofixes: run twice, no diff' },
    { heading: 'Gate', body: 'A GitHub Action gates every PR' },
  ];
  assert.deepEqual(validateHero(heroDoc({ mode: 'strip', cards })).errors, []);
  assert.deepEqual(validateHero(heroDoc({ mode: 'wall', cards })).errors, []);
});

test('validateHero rejects strip and wall modes with fewer than 3 cards', () => {
  const cards = [
    { heading: 'Audit', body: '49 checks' },
    { heading: 'Fix', body: 'run twice, no diff' },
  ];
  const strip = validateHero(heroDoc({ mode: 'strip', cards }));
  assert.ok(strip.errors.some((error) => /mode strip requires at least 3 cards/.test(error)), 'expected a strip minimum error');
  const wall = validateHero(heroDoc({ mode: 'wall', cards }));
  assert.ok(wall.errors.some((error) => /mode wall requires at least 3 cards/.test(error)), 'expected a wall minimum error');
  const noCards = validateHero(heroDoc({ mode: 'wall' }));
  assert.ok(noCards.errors.some((error) => /mode wall requires at least 3 cards/.test(error)), 'expected a wall minimum error without cards');
});

test('validateHero rejects an unknown mode by listing every mode', () => {
  const { errors } = validateHero(heroDoc({ mode: 'mesh' }));
  assert.ok(errors.some((error) => /mode/.test(error) && /split\|copy-only\|strip\|wall/.test(error)), 'expected a mode enum error');
});

test('validateHero keeps copy-only cards as a warning, not an error', () => {
  const { errors, warnings } = validateHero(heroDoc({ mode: 'copy-only', cards: [{ heading: 'h', body: 'b' }] }));
  assert.deepEqual(errors, []);
  assert.ok(warnings.some((warning) => /ignored/.test(warning)), 'expected an ignored-cards warning');
});

test('check-slot.mjs accepts strip and wall hero docs with 3 cards', () => {
  const cards = [
    { heading: 'h1', body: 'b1' },
    { heading: 'h2', body: 'b2' },
    { heading: 'h3', body: 'b3' },
  ];
  for (const mode of ['strip', 'wall']) {
    const exit = withTempSlot(heroDoc({ mode, cards }), (file) => checkSlotExit([file]));
    assert.equal(exit, 0, `expected check-slot to accept mode ${mode}`);
  }
});

test('check-slot.mjs still accepts the committed hero demo in split mode', () => {
  assert.equal(checkSlotExit([HERO_DEMO]), 0);
});

test('validateSlot on a hero document points at validateHero', () => {
  const { errors } = validateSlot(heroDoc());
  assert.ok(errors.some((error) => /use validateHero/.test(error)), 'expected the validateHero redirect error');
});

test('check-slot.mjs accepts the committed hero demo JSON and prints ok', () => {
  const result = spawnSync(process.execPath, [CHECK_SLOT, HERO_DEMO], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /rdk-hero\.json: ok/);
});

test('check-slot.mjs accepts both committed demo documents in one run', () => {
  assert.equal(checkSlotExit([DEMO, HERO_DEMO]), 0);
});

test('check-slot.mjs accepts the committed mode gallery and each file states its own mode', () => {
  const dir = join(ROOT, 'demo', 'hero-modes');
  const files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
  assert.deepEqual(files, ['copy-only.json', 'diff.json', 'rail.json', 'report.json', 'split.json', 'strip.json', 'wall.json']);
  for (const name of files) {
    const doc = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    assert.equal(doc.mode, name.replace(/\.json$/, ''), `${name} must declare its own mode`);
    assert.equal(checkSlotExit([join(dir, name)]), 0, `expected check-slot to accept ${name}`);
  }
});

test('readme.demo_asset accepts a fixture repo whose demo/ contains the hero doc', async () => {
  const readme = [
    '# Hero repo',
    '',
    'A readme body long enough to count as a real readme for the audit tallies,',
    'so the demo-asset gate can be exercised in isolation from readme.exists.',
    '',
    '## Quickstart',
    '',
    '```bash',
    'npm install hero-repo',
    '```',
    '',
    '![demo](assets/hero.png)',
    '',
  ].join('\n');
  const pkg = { name: 'hero-repo', version: '1.0.0', description: 'hero demo asset gate package', bin: { 'hero-repo': 'cli.js' } };
  const dir = makeRepo({ 'package.json': JSON.stringify(pkg), 'README.md': readme, 'demo/rdk-hero.json': readFileSync(HERO_DEMO, 'utf8') });
  try {
    const report = await audit(dir, { online: false });
    const finding = report.findings.find((f) => f.id === 'readme.demo_asset') || null;
    assert.equal(finding, null);
  } finally {
    removeRepo(dir);
  }
});
