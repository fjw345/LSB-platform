import './styles.css';
import { serializeBmp, toRgbaFrame } from '../core/bmp-codec';
import { calculateMaxEmbedBytes, embedSequential, encodeUtf8, extractSequential } from '../core/lsb-sequential';
import { BUILT_IN_TEST_IMAGES, createBuiltInTestBmp } from '../fixtures/bmp-generator';
import type { BmpImage, EmbedResult, LsbHeaderMode } from '../types';
import { button, canvas, el, log, number, select, text } from './dom';
import { download, paint, readImage } from './image';
import { landscape } from './demo';
import { initPlanes } from './views/bitplane-view';
import { initExperiments } from './views/experiments-view';

const input = el<HTMLTextAreaElement>('input');
const result = el<HTMLTextAreaElement>('result');
const file = el<HTMLInputElement>('file');
const samples = select('samples');
const expected = el<HTMLInputElement>('expected');
const mode = () => select('mode').value as LsbHeaderMode;
let original: BmpImage;
let embedded: EmbedResult | undefined;
let filename = '';
let loadId = 0;

function updateCapacity() {
  const max = calculateMaxEmbedBytes(original, mode());
  el('reference').hidden = mode() !== 'no-header';
  expected.max = String(max);
  const used = encodeUtf8(input.value).length;
  const usage = el<HTMLProgressElement>('usage');
  usage.max = Math.max(max, 1);
  usage.value = Math.min(used, max);
  text('capacity', number(max));
  text('count', `${number(used)} / ${number(max)} 字节`);
  input.setAttribute('aria-invalid', String(used > max));
  button('embed').disabled = used === 0 || used > max;
  text('hint', max === 0 ? '容量不足，请切换到无头教学模式或更换图片'
    : used > max ? `超出容量 ${number(used - max)} 字节`
    : !used && !result.value ? '输入至少 1 字节即可嵌入，也可直接提取' : '');
}

function clearResult() {
  result.value = '';
  button('copy').disabled = true;
}

function showOutput(output?: EmbedResult) {
  embedded = output;
  expected.value = output && mode() === 'no-header' ? String(output.payloadByteLength) : '';
  clearResult();
  button('save').disabled = !output;
  button('zoomOut').disabled = !output;
  canvas('carrier').hidden = !output;
  el('empty').hidden = !!output;
  if (output) paint(canvas('carrier'), output.image, toRgbaFrame(output.image));
  text('targetName', output ? filename : '尚未生成图片');
  text('length', output ? number(output.payloadByteLength) + ' 字节' : '—');
  text('bits', output ? number(output.payloadBitCount) + ' bit' : '—');
  text('used', output ? number(output.usedCarrierBytes) + ' 字节' : '—');
}

function load(data: ArrayBuffer | Uint8Array, name: string, message = '') {
  const { image, mode, notes } = readImage(data);
  loadId++;
  original = image;
  filename = name.replace(/\.bmp$/i, '') + '-lsb.bmp';
  select('mode').value = mode;
  input.value = message;
  paint(canvas('original'), image, toRgbaFrame(image));
  text('sourceName', name);
  text('size', `${image.width} × ${image.height} px`);
  text('format', image.bitCount === 8 ? '8 位灰度' : '24 位真彩');
  text('order', image.bottomUp ? '自底向上' : '自顶向下');
  showOutput();
  updateCapacity();
  log(`已读取 ${name}` + (mode === 'no-header' ? '，已切换到无头教学模式' : ''));
  notes.forEach(note => log(note, true));
}

function embed() {
  try {
    const output = embedSequential(original, input.value, { mode: mode() });
    showOutput(output);
    log(`已嵌入 ${number(output.payloadByteLength)} 字节，占用 ${number(output.usedCarrierBytes)} 个载体字节`);
  } catch (error) {
    log((error as Error).message, true);
  }
}

function extract() {
  if (mode() === 'no-header' && !expected.reportValidity()) return;
  const data = extractSequential(embedded?.image ?? original, {
    mode: mode(),
    expectedByteLength: mode() === 'no-header' && expected.value ? expected.valueAsNumber : undefined,
  });
  result.value = data.ok ? data.text : '';
  button('copy').disabled = !result.value;
  log(data.warning || `已从${embedded ? '嵌入后的图片' : '原始图片'}提取 ${number(data.payloadByteLength)} 字节`,
      !data.ok || data.textDecodingFailed);
  if (!data.ok) text('hint', '未能提取有效信息，请检查图片与嵌入模式');
  else updateCapacity();
  if (window.innerWidth <= 960) result.scrollIntoView({ block: 'center' });
}

async function openFile(selected?: File) {
  if (!selected) return;
  const id = ++loadId;
  try {
    if (!/\.bmp$/i.test(selected.name)) throw new Error('请选择 .bmp 或 .BMP 文件');
    const data = await selected.arrayBuffer();
    if (id === loadId) load(data, selected.name);
  } catch (error) {
    if (id !== loadId) return;
    log(`读取失败，保留当前图片。${(error as Error).message}`, true);
  }
}

function demo() {
  load(landscape(), 'sunset-lake.bmp', 'Hello, LSB! 你好，世界。');
  embed();
}

function zoom(image: BmpImage, title: string) {
  text('viewTitle', title);
  paint(canvas('large'), image, toRgbaFrame(image));
  el<HTMLDialogElement>('viewer').showModal();
}

for (const item of BUILT_IN_TEST_IMAGES) samples.add(new Option(item.label, item.id));
samples.onchange = () => {
  const item = BUILT_IN_TEST_IMAGES.find(sample => sample.id === samples.value)!;
  samples.selectedIndex = 0;
  load(createBuiltInTestBmp(item.id), item.fileName);
};
button('open').onclick = () => file.click();
file.onchange = () => { void openFile(file.files?.[0]); file.value = ''; };
document.ondragover = event => event.preventDefault();
document.ondrop = event => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  if (el('workspace').hidden) button('home').click();
  void openFile(event.dataTransfer?.files[0]);
};
expected.oninput = clearResult;
input.oninput = () => {
  if (embedded) showOutput();
  updateCapacity();
};
select('mode').onchange = () => {
  showOutput();
  updateCapacity();
  log('模式已切换，请按当前模式重新嵌入或提取');
};
button('embed').onclick = embed;
button('extract').onclick = extract;
button('save').onclick = () => {
  if (!embedded) return;
  download(serializeBmp(embedded.image), filename);
  log('已发起下载 ' + filename);
};
button('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(result.value);
    log('提取结果已复制');
  } catch {
    result.select();
    log('请手动复制已选中的提取结果', true);
  }
};
button('zoomIn').onclick = () => zoom(original, '原始图片');
button('zoomOut').onclick = () => { if (embedded) zoom(embedded.image, '嵌入后的图片'); };
button('guide').onclick = () => el<HTMLDialogElement>('help').showModal();
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.querySelector('button')!.onclick = () => dialog.close();
});
button('clear').onclick = () => {
  el('events').replaceChildren();
  el('notice').hidden = true;
};
button('reset').onclick = demo;
demo();
el('notice').hidden = true;
const showPlanes = initPlanes(() => ({ original, carrier: embedded?.image }));
const showExperiments = initExperiments(() => ({
  original, embedded, filename, sourceName: el('sourceName').textContent!,
  message: input.value, mode: mode(),
}));
const views = { home: 'workspace', observe: 'planes', advanced: 'experiments' };
for (const [id, view] of Object.entries(views)) {
  button(id).onclick = () => {
    for (const [item, section] of Object.entries(views)) {
      el(section).hidden = section !== view;
      button(item).setAttribute('aria-pressed', String(item === id));
    }
    if (id === 'observe') showPlanes();
    if (id === 'advanced') showExperiments();
  };
}
for (const id of ['back', 'labBack', 'prepare']) {
  button(id).onclick = () => {
    button('home').click();
    if (id === 'prepare') input.focus();
    else button('home').focus();
  };
}
