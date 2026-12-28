import './experiments.css';
import { toRgbaFrame } from '../../core/bmp-codec';
import { calculateMaxEmbedBytes, encodeUtf8 } from '../../core/lsb-sequential';
import type { BmpImage, CropMargins, EmbedResult, LsbHeaderMode, NoiseConfig } from '../../types';
import { button, canvas, el, number, select, text } from '../dom';
import { paint, readImage } from '../image';

type LabInput = {
  original: BmpImage;
  embedded?: EmbedResult;
  filename: string;
  sourceName: string;
  message: string;
  mode: LsbHeaderMode;
};

const labs = {
  noise: ['噪声参数', '注入噪声并提取', '修改字节数 / 占比'],
  jpeg: ['JPEG 转存步骤', '对比提取结果', '长度头状态'],
  crop: ['剪裁范围', '剪裁并提取', '长度头状态'],
  keyed: ['随机间隔参数', '按密钥嵌入并提取', '修改字节数 / 占比'],
};
const field = (id: string) => el<HTMLInputElement>(id);
const size = ({ width, height }: Pick<BmpImage, 'width' | 'height'>) => `${width} × ${height} px`;

function updateNoise() {
  const config: NoiseConfig = {
    coverage: field('coverage').valueAsNumber / 100,
    seed: field('seed').valueAsNumber,
    scope: select('scope').value as NoiseConfig['scope'],
    mode: select('noiseMode').value as NoiseConfig['mode'],
    maxAmplitude: Number(select('amplitude').value),
  };
  const flip = config.mode === 'low-bit-flip';
  select('amplitude').disabled = flip;
  text('percent', field('coverage').value + '%');
  text('noiseHint', `随机选取 ${field('coverage').value}% 的${config.scope === 'channel' ? '通道字节' : '像素'}，` +
    (flip ? '翻转低位。' : `施加最大 ±${config.maxAmplitude} 的扰动。`) + '固定种子和参数可复现实验。');
  return Number.isSafeInteger(config.seed) ? '' : '随机种子需填写有效整数。';
}

function updateCrop(image: BmpImage) {
  const margins: CropMargins = {
    top: field('cropTop').valueAsNumber, bottom: field('cropBottom').valueAsNumber,
    left: field('cropLeft').valueAsNumber, right: field('cropRight').valueAsNumber,
  };
  const { top, bottom, left, right } = margins;
  const width = image.width - left - right;
  const height = image.height - top - bottom;
  const error = Object.values(margins).some(n => !Number.isSafeInteger(n) || n < 0)
    ? '四边的剪裁量都应为非负整数。'
    : width <= 0 || height <= 0 ? '剪裁后宽高必须大于 0，请减小边距。' : '';
  const box = el('cropBox');
  box.hidden = !!error;
  if (!error) {
    // 只标记保留区域，不改写 BMP 像素或文件头。
    box.style.inset = `${100*top/image.height}% ${100*right/image.width}% ${100*bottom/image.height}% ${100*left/image.width}%`;
  }
  text('cropSize', error ? '—' : size({ width, height }));
  text('cropHint', `青色框内为保留区域。当前图片${image.bottomUp ? '自底向上' : '自顶向下'}存储，可分别尝试剪去顶部或底部 1 行。`);
  return error;
}

function updateKey({ original, message }: LabInput) {
  const step = field('maxStep').valueAsNumber;
  const capacity = calculateMaxEmbedBytes(original, 'standard');
  if (!capacity) return '图片容量不足，请在工作台选择更大的图片。';
  if (!message) return '请先在工作台输入待嵌入的信息。';
  if (encodeUtf8(message).length > capacity) return '文本超过标准长度头模式的可用容量。';
  if (!Number.isSafeInteger(step) || step < 1) return '最大步长 K 必须是正整数。';
  if (!field('labKey').value.trim()) return '请输入密钥，不能只包含空格。';
  return '';
}

export function initExperiments(getInput: () => LabInput) {
  const tabs = document.querySelectorAll<HTMLButtonElement>('.lab-switch button');
  let active: keyof typeof labs = 'noise';
  let carrier: BmpImage | undefined;
  let imported: { image: BmpImage; name: string } | undefined;
  let showImported = false;
  let request = 0;

  function resetImport(message = '') {
    request++;
    imported = undefined;
    showImported = false;
    el('importInfo').removeAttribute('data-error');
    text('importInfo', message);
  }

  function validate() {
    const input = getInput();
    let error = '';
    if (active === 'noise') error = updateNoise();
    if (active === 'crop') error = updateCrop(input.original);
    if (active === 'keyed') error = updateKey(input);
    if (active === 'jpeg' && input.original.bitCount !== 24) {
      error = 'JPEG 回环需要 24 位真彩 BMP，请更换图片后嵌入信息。';
    }
    text('labError', error);
  }

  function render() {
    const { original, embedded, message, mode, sourceName, filename } = getInput();
    if (carrier !== embedded?.image) {
      carrier = embedded?.image;
      resetImport();
    }
    const keyed = active === 'keyed';
    const jpeg = active === 'jpeg';
    const compare = jpeg && !!imported;
    const roundTrip = compare && showImported ? imported : undefined;
    const useCarrier = !keyed && !!carrier;
    const image = roundTrip?.image ?? (useCarrier ? carrier! : original);
    const [title, action, metric] = labs[active];
    text('settingsTitle', title);
    text('labReset', jpeg ? '清除导入' : '重置参数');
    button('labReset').disabled = jpeg && !el('importInfo').textContent;
    text('runLab', action);
    text('extraMetric', metric);
    for (const tab of tabs) {
      const id = tab.getAttribute('aria-controls')!;
      tab.setAttribute('aria-pressed', String(id === active));
      el(id).hidden = id !== active;
    }
    button('downloadCarrier').disabled = button('importBmp').disabled = carrier?.bitCount !== 24;
    button('compareBmp').hidden = !compare;
    text('compareBmp', roundTrip ? '查看载体图' : '查看转存图');
    el('labFormat').hidden = compare;
    text('labFormat', image.bitCount === 24 ? '24 位真彩' : '8 位灰度');
    text('previewTitle', roundTrip ? '转存图预览' : useCarrier ? '载体图预览' : '原图预览');
    text('labName', roundTrip?.name ?? (useCarrier ? filename : sourceName));
    text('labSize', size(image));
    text('labMode', keyed ? '密钥随机间隔' : mode === 'standard' ? '顺序 LSB' : '无头教学模式');
    text('bytesTitle', keyed ? '待嵌入长度' : '载荷长度');
    text('labBytes', keyed ? number(encodeUtf8(message).length) + ' 字节'
      : embedded ? number(embedded.payloadByteLength) + ' 字节' : '尚未嵌入');
    text('referenceLabel', keyed ? '待嵌入信息' : '原始信息');
    el<HTMLTextAreaElement>('referenceText').value = keyed || embedded ? message : '';
    button('prepare').hidden = keyed ? !!message : !!embedded;
    text('prepare', keyed ? '前往工作台输入信息' : '前往工作台嵌入信息');
    el('labFrame').style.setProperty('--ratio', String(image.width / image.height));
    paint(canvas('labCanvas'), image, toRgbaFrame(image));
    el('cropBox').hidden = true;
    validate();
  }

  async function importBmp(file: File) {
    const reference = carrier;
    if (reference?.bitCount !== 24) return;
    resetImport('正在读取…');
    const id = request;
    render();
    try {
      if (!/\.bmp$/i.test(file.name)) throw new Error('请选择转存后的 24 位 BMP 文件。');
      const buffer = await file.arrayBuffer();
      if (id !== request || reference !== getInput().embedded?.image) return;
      const { image } = readImage(buffer);
      if (image.bitCount !== 24) throw new Error('位深不符，请另存为 24 位 BMP。');
      if (image.width !== reference.width || image.height !== reference.height) {
        throw new Error(`尺寸不符，导入图为 ${size(image)}，需要 ${size(reference)}。`);
      }
      imported = { image, name: file.name };
      showImported = true;
      text('importInfo', '位深与尺寸一致，可切换预览两幅图片。');
    } catch (error) {
      if (id !== request || reference !== getInput().embedded?.image) return;
      el('importInfo').setAttribute('data-error', '');
      text('importInfo', '导入失败。' + (error as Error).message);
    }
    render();
  }

  function reveal(visible: boolean) {
    field('labKey').type = visible ? 'text' : 'password';
    text('revealKey', visible ? '隐藏' : '显示');
  }

  for (const tab of tabs) {
    tab.onclick = () => {
      active = tab.getAttribute('aria-controls') as keyof typeof labs;
      reveal(false);
      render();
    };
  }
  for (const id of ['noise', 'crop', 'keyed']) el(id).oninput = validate;
  button('revealKey').onclick = () => reveal(field('labKey').type === 'password');
  button('downloadCarrier').onclick = () => button('save').click();
  const picker = field('roundTrip');
  button('importBmp').onclick = () => picker.click();
  picker.onchange = () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (file) void importBmp(file);
  };
  button('compareBmp').onclick = () => {
    showImported = !showImported;
    render();
  };
  button('labReset').onclick = () => {
    for (const item of el(active).querySelectorAll('input')) item.value = item.defaultValue;
    for (const item of el(active).querySelectorAll('select')) item.selectedIndex = 0;
    if (active === 'jpeg') resetImport();
    reveal(false);
    render();
  };
  return () => {
    reveal(false);
    render();
  };
}
