export function el<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

export const button = (id: string) => el<HTMLButtonElement>(id);
export const canvas = (id: string) => el<HTMLCanvasElement>(id);
export const select = (id: string) => el<HTMLSelectElement>(id);
export const text = (id: string, value: string) => { el(id).textContent = value; };
export const number = (n: number) => n.toLocaleString('zh-CN');

export function log(message: string, warning = false) {
  const events = el('events');
  const entry = document.createElement('li');
  if (warning) entry.className = 'warn';
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const content = document.createElement('span');
  content.textContent = message;
  entry.append(time, content);
  events.prepend(entry);
  events.scrollTop = 0;
  if (events.childElementCount > 50) events.lastElementChild?.remove();
}
