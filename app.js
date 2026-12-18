'use strict';

const byId = id => document.getElementById(id);
const list = byId('tasks');
const editor = byId('editor');
const title = byId('title');
const description = byId('description');
const priorities = {
  none: 'Без приоритета',
  high: 'Высокий приоритет',
  medium: 'Средний приоритет',
  low: 'Низкий приоритет'
};

function priorityOf(task) {
  return task?.priority ?? 'none';
}

let seriesList = [];
let tasks = [];
let categories = [];
const category = byId('category');
const catDialog = byId('categories');
let selectedCat;

function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function tagFor(cat) {
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.style.setProperty('--tag', cat.color);
  tag.textContent = cat.name;
  return tag;
}

function fillCategories(select, value) {
  select.replaceChildren(new Option('Без категории', ''));
  for (const cat of categories) select.add(new Option(cat.name, cat.id));
  select.value = categories.some(c => c.id === value) ? value : '';
}

function editCategory(cat) {
  selectedCat = cat;
  byId('cat-name').value = cat?.name ?? '';
  byId('color').value = cat?.color ?? '#3065ed';
  byId('cat-name').labels[0].textContent = cat ? 'Изменить категорию' : 'Новая категория';
  byId('cat-save').textContent = cat ? 'Сохранить' : 'Создать';
  byId('cat-delete').hidden = byId('cat-cancel').hidden = !cat;
  byId('cat-error').hidden = true;
  byId('cat-list').replaceChildren(...categories.map(item => {
    const button = document.createElement('button');
    button.append(tagFor(item));
    button.onclick = () => { editCategory(item); byId('cat-name').focus(); };
    return button;
  }));
}

byId('manage').onclick = byId('manage-task').onclick = () => {
  editCategory(null);
  catDialog.showModal();
};
byId('cat-close').onclick = () => catDialog.close();
byId('cat-cancel').onclick = () => editCategory(null);

async function saveCategory(remove) {
  if (saving || !database) return;
  const name = byId('cat-name').value.trim();
  const color = byId('color').value;
  if (!remove && (!name || name.length > 40 || !/^#[a-f0-9]{6}$/i.test(color))) {
    byId('cat-name').focus();
    return;
  }
  const id = selectedCat?.id ?? newId();
  saving = true;
  try {
    await access(null, null, { id, name, color, remove, expected:selectedCat, creating: !selectedCat });
    fillCategories(category, editor.open && !selectedCat ? id : category.value);
    editCategory(null);
    render();
    feedback(remove ? "Категория удалена" : "Категория сохранена");
  } catch (error) {
    if (error.message==='conflict') { await refresh(); editCategory(null); }
    byId('cat-error').hidden = false;
  } finally {
    saving = false;
  }
}
byId('cat-form').onsubmit = event => { event.preventDefault(); saveCategory(false); };
byId('cat-delete').onclick = () => {
  if (selectedCat && confirm('Удалить категорию «' + selectedCat.name + '»? Задачи сохранятся.')) saveCategory(true);
};
let editing = null;
let saving = false;

function activeLabel(n) {
  const singular = n % 10 === 1 && n % 100 !== 11;
  return n + (singular ? ' активная' : ' активных');
}

const dateField = byId('date');
const timeField = byId('time');
const two = n => String(n).padStart(2, '0');

function dayKey(now, offset = 0) {
  const d = new Date(now);
  d.setDate(d.getDate() + offset);
  return [String(d.getFullYear()).padStart(4, '0'), two(d.getMonth() + 1), two(d.getDate())].join('-');
}

function validDue({ date = '', time = '' }) {
  if (date === '') return time === '';
  return typeof date === 'string' && date >= '0001-01-01' && /^\d{4}-\d\d-\d\d$/.test(date)
    && validDate(date + 'T00:00:00.000Z')
    && typeof time === 'string' && (!time || /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
}

function overdue(task, now) {
  if (!task.date || task.done) return false;
  const today = dayKey(now);
  return task.date < today || (task.date === today && !!task.time &&
    task.time <= two(now.getHours()) + ':' + two(now.getMinutes()));
}

function dueLabel({ date, time }, now) {
  const day = date === dayKey(now) ? 'Сегодня' : date === dayKey(now, 1) ? 'Завтра'
    : date.split('-').reverse().join('.');
  return day + (time ? ', ' + time : '');
}

function updateDue() {
  timeField.disabled = !dateField.value;
  if (timeField.disabled) timeField.value = '';
  byId('when').textContent = 'Срок · ' + (dateField.value
    ? dueLabel({ date: dateField.value, time: timeField.value }, new Date()) : 'без срока');
}
dateField.oninput = timeField.oninput = updateDue;
for (const [id, offset] of [['today', 0], ['tomorrow', 1], ['undate', null]]) {
  byId(id).onclick = () => {
    dateField.value = offset === null ? '' : dayKey(new Date(), offset);
    updateDue();
  };
}

function tick() {
  if (!document.hidden && (page !== 'all' || seriesList.length || tasks.some(t => t.date))) render();
  setTimeout(tick, 60010 - Date.now() % 60000);
}

const filterIds = ['status', 'due', 'group', 'level'];
const viewKey = 'mobile-tm-view';
const sort = byId('sort');
const filter = key => byId(key + '-filter');
let view = { sort: 'manual', status: '', due: '', group: '', level: '' };
try {
  const saved = JSON.parse(localStorage.getItem(viewKey));
  for (const key of Object.keys(view)) {
    if (typeof saved?.[key] !== 'string') continue;
    const valid = key === 'group' ? /^(none|[a-f0-9]{32})$/.test(saved.group)
      : Array.from((key === 'sort' ? sort : filter(key)).options).some(o => o.value === saved[key]);
    if (valid) view[key] = saved[key];
  }
} catch { }

function saveView(keys=filterIds) {
  if (database) savePreferences(keys);
}
function applyView(keys) {
  saveView(keys);
  render();
}
for (const key of filterIds) {
  filter(key).onchange = () => { view[key] = filter(key).value; applyView([key]); };
}
sort.onchange = () => { view.sort = sort.value; applyView(['sort']); };
byId('filter-btn').onclick = () => byId('filters').showModal();
byId('sort-btn').onclick = () => byId('sorting').showModal();
byId('filters-close').onclick = () => byId('filters').close();
byId('sort-close').onclick = () => byId('sorting').close();
byId('reset').onclick = byId('clear').onclick = () => {
  for (const key of filterIds) view[key] = '';
  byId('filters').close();
  applyView();
};

function updateControls() {
  const group = filter('group');
  group.replaceChildren(new Option('Все категории', ''), new Option('Без категории', 'none'));
  for (const cat of categories) group.add(new Option(cat.name, cat.id));
  if (view.group && view.group !== 'none' && !categories.some(c => c.id === view.group)) {
    view.group = '';
    saveView(['group']);
  }
  for (const key of filterIds) filter(key).value = view[key];
  sort.value = view.sort;
  const count = filterIds.filter(k => view[k]).length;
  byId('filter-btn').textContent = count ? 'Фильтры · ' + count : 'Фильтры';
  byId('filter-btn').classList.toggle('active', !!count);
  byId('reset').hidden = !count;
  byId('sort-btn').textContent = view.sort === 'manual' ? 'Сортировка' : sort.selectedOptions[0].text;
  byId('sort-btn').classList.toggle('active', view.sort !== 'manual');
  return count;
}

const byTitle = new Intl.Collator('ru',{sensitivity:'base'});
const ranks = { high: 0, medium: 1, low: 2, none: 3 };
const dueKey = t => t.date ? t.date + 'T' + (t.time || '24:00') : 'Z';
function visibleTasks(source, options, now) {
  const days = { today: dayKey(now), tomorrow: dayKey(now, 1) };
  const compare = {
    manual: () => 0,
    priority: (a, b) => ranks[priorityOf(a)] - ranks[priorityOf(b)],
    due: (a, b) => dueKey(a).localeCompare(dueKey(b)),
    new: (a, b) => b.createdAt.localeCompare(a.createdAt),
    old: (a, b) => a.createdAt.localeCompare(b.createdAt),
    name: (a, b) => byTitle.compare(a.title,b.title)
  };
  return source.filter(t => {
    if (options.status && t.done !== (options.status === 'done')) return false;
    if (options.level && priorityOf(t) !== options.level) return false;
    if (options.group && (t.category || 'none') !== options.group) return false;
    if (options.due === 'late') return overdue(t, now);
    if (options.due === 'none') return !t.date;
    return !options.due || t.date === days[options.due];
  }).sort((a, b) => Number(a.done) - Number(b.done) || compare[options.sort](a, b));
}

function manualOrder(source) {
  return source.slice().sort((a, b) => (a.position ?? -1) - (b.position ?? -1)
    || b.createdAt.localeCompare(a.createdAt));
}

let drag = null;
let movingId;
const moveDialog = byId('move');
byId('move-close').onclick = () => moveDialog.close();
function activeOrder(id) {
  const items=manualOrder(expand(tasks,seriesList,'all',new Date()).filter(t=>!t.done));
  const pin=!!items.find(t=>t.id===id)?.pinned;
  return items.filter(t=>!id || !!t.pinned===pin).map(t=>t.id);
}

async function moveTask(id, to) {
  const ids = activeOrder(id);
  const from = ids.indexOf(id);
  if (saving || from < 0 || to < 0 || to >= ids.length || from === to) return;
  const reordered = ids.slice();
  reordered.splice(from, 1);
  reordered.splice(to, 0, id);
  saving = true;
  try {
    await access(null, null, null, { ids, reordered, id });
    render();
    list.querySelector('[data-task="' + id + '"]')?.focus({ preventScroll: true });
  } catch {
    await refresh();
    byId('warning').textContent = 'Порядок не сохранён. Проверьте список и повторите попытку.';
    byId('warning').hidden = false;
  } finally {
    saving = false;
  }
}

for (const [button, delta] of [['up', -1], ['down', 1]]) {
  byId(button).onclick = () => {
    moveDialog.close();
    moveTask(movingId, activeOrder(movingId).indexOf(movingId) + delta);
  };
}

function positionDrag() {
  const { y, row, start, index, rows } = drag;
  row.style.transform = 'translateY(' + (y + scrollY - start) + 'px)';
  let to = index;
  rows.forEach((other, i) => {
    if (i === index) return;
    const box = other.getBoundingClientRect();
    const center = box.top + box.height / 2;
    if (i < index && y < center) to = Math.min(to, i);
    if (i > index && y > center) to = Math.max(to, i);
  });
  drag.to = to;
  for (const [i, other] of rows.entries()) {
    other.classList.toggle('before-drop', i === to && to < index);
    other.classList.toggle('after-drop', i === to && to > index);
  }
}

function edgeScroll() {
  if (!drag?.started) return;
  const direction = drag.y < 52 ? -1 : drag.y > innerHeight - 60 ? 1 : 0;
  if (direction) {
    scrollBy(0, direction * 8);
    positionDrag();
  }
  drag.frame = requestAnimationFrame(edgeScroll);
}

function makeGrip(task, row) {
  const grip = document.createElement('button');
  grip.className = 'grip';
  grip.textContent = '⠿';
  grip.dataset.task = task.id;
  grip.setAttribute('aria-label', 'Переместить: ' + task.title);
  let suppress = false;
  grip.onclick = event => {
    if (suppress && event.detail) return;
    const ids = activeOrder(task.id);
    movingId = task.id;
    byId('moving-name').textContent = task.title;
    byId('up').disabled = ids[0] === task.id;
    byId('down').disabled = ids.at(-1) === task.id;
    moveDialog.showModal();
  };
  grip.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0 || saving || drag) return;
    suppress = false;
    const rows = Array.from(list.querySelectorAll(task.pinned ? 'li.pinned' : 'li[data-id]:not(.done,.pinned)'));
    const index = rows.indexOf(row);
    grip.setPointerCapture(event.pointerId);
    drag = { row, rows, index, to: index, pointer: event.pointerId, start: event.clientY + scrollY };
  };
  grip.onpointermove = event => {
    if (drag?.pointer !== event.pointerId) return;
    drag.y = event.clientY;
    if (!drag.started) {
      if (Math.abs(drag.y + scrollY - drag.start) < 6) return;
      drag.started = suppress = true;
      row.classList.add('dragging');
      edgeScroll();
    }
    positionDrag();
  };
  grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = event => {
    if (drag?.pointer !== event.pointerId) return;
    const { to, rows, frame, started } = drag;
    cancelAnimationFrame(frame);
    drag = null;
    row.style.removeProperty('transform');
    for (const other of rows) other.classList.remove('dragging', 'before-drop', 'after-drop');
    if (started && event.type === 'pointerup') moveTask(task.id, to);
  };
  return grip;
}

const query = byId('query');
let returnState;
function openSearch() {
  if (page === 'search') return;
  returnState = { page, scroll:scrollY };
  page = 'search';
  query.value = '';
  render();
  scrollTo(0,0);
  query.focus();
}
function closeSearch() {
  page = returnState.page;
  render();
  while (appendRows && document.documentElement.scrollHeight < returnState.scroll+innerHeight) appendRows();
  scrollTo(0,returnState.scroll);
}
byId('search-close').onclick = closeSearch;
byId('search-open').onclick = openSearch;
byId('clear-query').onclick = () => { query.value = ''; render(); query.focus(); };
query.oninput = render;
query.onkeydown = e => { if (e.key === 'Escape') closeSearch(); };
const normalize = value => value.toLocaleLowerCase('ru').trim().replace(/\s+/gu, ' ');
function searchGroups(items) {
  const needle = normalize(query.value);
  const labels = new Map(categories.map(c => [c.id,c.name]));
  const matches = needle ? items.filter(t =>
    [t.title,t.description,labels.get(t.category) || ''].some(text => normalize(text).includes(needle))) : [];
  byId('search-status').textContent = !needle ? 'Введите название, описание или категорию'
    : matches.length ? 'Найдено · ' + matches.length : 'Ничего не найдено';
  byId('clear-query').disabled = !query.value;
  return [['Активные', matches.filter(t => !t.done)], ['Выполненные', matches.filter(t => t.done)]];
}
let page = 'daily';
const tabs = document.querySelectorAll('[data-page]');
for (const tab of tabs) {
  tab.onclick = () => {
    page = tab.dataset.page;
    render();
    animateIn(document.querySelector('main'));
    scrollTo(0, 0);
  };
}

const localDay = key => new Date(key + 'T12:00:00');
function shiftMonth(key, amount) {
  const d = localDay(key);
  const wanted = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + amount);
  const end = new Date(d);
  end.setMonth(end.getMonth() + 1, 0);
  d.setDate(Math.min(wanted, end.getDate()));
  return dayKey(d);
}

let selectedDay = dayKey(new Date());
let mode = 'month';
const modes = document.querySelectorAll('[data-mode]');
try {
  const last = localStorage.getItem('mobile-tm-calendar');
  if (['month','week','day'].includes(last)) mode = last;
} catch { }
for (const button of modes) {
  button.onclick = () => {
    mode = button.dataset.mode;
    if (database) savePreferences(['mode']);
    render();
  };
}
function selectDay(key) {
  if (!validDue({date:key}) || key < '0001-01-01') return;
  selectedDay = key;
  render();
}
function step(amount) {
  selectDay(mode === 'month' ? shiftMonth(selectedDay, amount)
    : dayKey(localDay(selectedDay), amount * (mode === 'week' ? 7 : 1)));
}
byId('prev').onclick = () => step(-1);
byId('next').onclick = () => step(1);
byId('jump').onclick = () => selectDay(dayKey(new Date()));

function calendarRange() {
  const first = localDay(selectedDay);
  if (mode === 'day') return [selectedDay];
  if (mode === 'month') first.setDate(1);
  const offset = (first.getDay() + 6) % 7;
  const end = new Date(first);
  end.setMonth(end.getMonth() + 1, 0);
  const size = mode === 'week' ? 7 : Math.ceil((offset + end.getDate()) / 7) * 7;
  return Array.from({length:size}, (_, i) => dayKey(first, i - offset));
}

function drawCalendar(source, now) {
  for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  const keys = calendarRange();
  const date = localDay(selectedDay);
  const format = (key, options) => localDay(key).toLocaleDateString('ru-RU', options);
  const short = { day:'numeric', month:'short' };
  byId('period').textContent = mode === 'week'
    ? format(keys[0], short) + ' – ' + format(keys.findLast(isDay), {...short, year:'numeric'})
    : date.toLocaleDateString('ru-RU', mode === 'month' ? {month:'long',year:'numeric'} : {day:'numeric',month:'long',year:'numeric'});
  byId('selected').textContent = format(selectedDay, {weekday:'short',day:'numeric',month:'long'});
  const grid = byId('grid');
  grid.replaceChildren();
  if (mode === 'day') return;
  const counts = new Map();
  for (const item of source) if (item.date) counts.set(item.date, (counts.get(item.date) || 0) + 1);
  for (const label of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']) {
    const span = document.createElement('span');
    span.textContent = label;
    grid.append(span);
  }
  for (const key of keys) {
    if (!isDay(key)) {
      grid.append(document.createElement('span'));
      continue;
    }
    const button = document.createElement('button');
    button.dataset.day = key;
    button.classList.toggle('outside', mode === 'month' && key.slice(0,7) !== selectedDay.slice(0,7));
    button.setAttribute('aria-pressed', String(key === selectedDay));
    if (key === dayKey(now)) button.setAttribute('aria-current', 'date');
    const count = counts.get(key) || 0;
    button.setAttribute('aria-label', longDate.format(localDay(key)) + ', задач ' + count);
    button.textContent = String(Number(key.slice(-2)));
    const badge = document.createElement('small');
    badge.textContent = count ? '• ' + count : '';
    button.append(badge);
    button.onclick = () => selectDay(key);
    grid.append(button);
  }
}
const folded = new Set();
const longDate = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
});

function dayGroups(source, key, now, daily) {
  const scheduled = source.filter(t => t.date === key);
  const done = scheduled.filter(t => t.done);
  const pending = scheduled.filter(t => !t.done && !(daily && overdue(t, now)));
  const byTime = (a, b) => dueKey(a).localeCompare(dueKey(b));
  const groups = [];
  if (daily) {
    byId('day-label').textContent = longDate.format(now);
    byId('left').textContent = 'Активные · ' + (scheduled.length - done.length);
    byId('finished').textContent = 'Выполнено · ' + done.length;
    byId('progress').max = scheduled.length || 1;
    byId('progress').value = done.length;
    groups.push(['Просроченные', source.filter(t => overdue(t, now)).sort(byTime)]);
  }
  groups.push(['По времени', pending.filter(t => t.time).sort(byTime)],
    ['Без времени', manualOrder(pending.filter(t => !t.time))],
    ['Выполненные', done.sort(byTime), true]);
  return groups;
}

function groupHeading(label, length, collapsible) {
  const li = document.createElement('li');
  li.className = label === 'Просроченные' ? 'group late' : 'group';
  li.textContent = label + ' · ' + length;
  if (collapsible) {
    const button = document.createElement('button');
    button.textContent = li.textContent + (folded.has(page) ? ' ▸' : ' ▾');
    button.setAttribute('aria-expanded', String(!folded.has(page)));
    button.onclick = () => {
      if (folded.has(page)) folded.delete(page);
      else folded.add(page);
      render();
    };
    li.replaceChildren(button);
  }
  return li;
}
let quickTask;
const quick = byId('quick');
function quickButton(task) {
  const button = document.createElement('button');
  button.className = 'quick';
  button.setAttribute('aria-label', 'Срок и действия: ' + task.title);
  button.append(document.querySelector('[data-page="calendar"] svg').cloneNode(true));
  button.onclick = () => {
    quickTask = task;
    byId('pin').hidden=task.done;
    byId('pin').querySelector('span').textContent=task.pinned?'Открепить':'Закрепить';
    byId('quick-name').textContent = task.title;
    byId('quick-date').value = task.date || '';
    quick.showModal();
  };
  return button;
}

byId('pin').onclick=()=>{
  if (!quickTask || quickTask.done || saving) return;
  quick.close();
  change(quickTask,{...quickTask,pinned:!quickTask.pinned,updatedAt:new Date().toISOString()});
};
function reschedule(date) {
  if (saving || !quickTask) return;
  const next = { ...quickTask, date, time: date ? quickTask.time || '' : '', updatedAt: new Date().toISOString() };
  if (!validDue(next)) return;
  quick.close();
  change(quickTask, next);
}
byId('quick-close').onclick = () => quick.close();
byId('quick-today').onclick = () => reschedule(dayKey(new Date()));
byId('quick-tomorrow').onclick = () => reschedule(dayKey(new Date(), 1));
byId('quick-clear').onclick = () => reschedule('');
byId('quick-form').onsubmit = event => {
  event.preventDefault();
  reschedule(byId('quick-date').value);
};
let selecting=false;
let selectionContext='';
let displayed=new Map();
const selectedTasks=new Set();
const bulk=byId('bulk');
const operation=byId('operation');

function exitSelection() {
  selecting=false;
  selectedTasks.clear();
  if (bulk.open) bulk.close();
}
function selectionState() {
  byId('choose-tasks').setAttribute('aria-pressed',String(selecting));
  byId('choose-tasks').hidden=selecting || !displayed.size;
  byId('selection').hidden=byId('mass-bar').hidden=!selecting;
  byId('selection-count').textContent='Выбрано: '+selectedTasks.size;
  for (const button of byId('mass-bar').children) button.disabled=!selectedTasks.size;
  byId('all-visible').textContent=selectedTasks.size===displayed.size ? 'Снять выбор':'Выбрать все';
  document.body.classList.toggle('selecting',selecting);
}
function paintSelection(row) {
  const checked=selectedTasks.has(row.dataset.id);
  row.classList.toggle('chosen',checked);
  for(const button of row.querySelectorAll('button')) button.setAttribute('aria-pressed',String(checked));
}
byId('choose-tasks').onclick=()=>{ clearFeedback(); selecting=true; render(); };
byId('leave-selection').onclick=()=>{exitSelection();render();};
byId('all-visible').onclick=()=>{
  if (selectedTasks.size===displayed.size) selectedTasks.clear();
  else for (const id of displayed.keys()) selectedTasks.add(id);
  for (const row of list.querySelectorAll('[data-id]')) paintSelection(row);
  selectionState();
};

function bulkPatch(task,action,value) {
  switch(action) {
    case 'finish': return !task.done ? {done:true}:null;
    case 'resume': return task.done ? {done:false}:null;
    case 'pin': return !task.done && !task.pinned ? {pinned:true}:null;
    case 'unpin': return !task.done && task.pinned ? {pinned:false}:null;
    case 'priority': return priorityOf(task)!==value ? {priority:value}:null;
    case 'category': return (task.category || '')!==value ? {category:value}:null;
    case 'undate': return task.date ? {date:'',time:''}:null;
    case 'today': case 'tomorrow': case 'date': return value && value!==task.date ? {date:value}:null;
    case 'trash': return {};
    default: return null;
  }
}
function planBulk() {
  const action=operation.value;
  for (const key of ['priority','category','date']) byId('mass-'+key).hidden=action!==key;
  let value=byId('mass-'+action)?.value;
  if (action==='today' || action==='tomorrow') value=dayKey(new Date(),action==='today'?0:1);
  const changes=[];
  for(const id of selectedTasks) {
    const task=displayed.get(id);
    const patch=task && bulkPatch(task,action,value);
    if (patch) changes.push({task,patch});
  }
  byId('mass-count').textContent='Изменятся: '+changes.length+' из '+selectedTasks.size+
    (changes.some(c=>c.task.seriesId)?'. Только выбранные повторения.':'');
  byId('mass-apply').disabled=!changes.length;
  return {changes,action};
}
function openBulk(action) {
  operation.value=action;
  fillCategories(byId('mass-category'),'');
  byId('mass-date').value=dayKey(new Date());
  byId('mass-error').textContent='';
  planBulk();
  bulk.showModal();
}
for(const button of byId('mass-bar').children) button.onclick=()=>openBulk(button.dataset.action);
bulk.oninput=bulk.onchange=planBulk;
byId('mass-close').onclick=()=>bulk.close();

function writeBulk(changes,action) {
  return transact(stores,true,(data,state,tx)=>{
    const before={data:{...data,series:structuredClone(data.series)},state:{version:state.version}};
    const plainTasks=new Map(data.tasks.map(t=>[t.id,t]));
    const series=new Map(data.series.map(s=>[s.id,s]));
    const touched=new Set();
    let position=action==='resume' ? nextPosition(data) : 0;
    const now=new Date().toISOString();
    const store=tx.objectStore('tasks');
    for(const {task,patch} of changes) {
      const part=series.get(task.seriesId);
      const original=task.original;
      const current=part ? instance(part,original) : plainTasks.get(task.id);
      ensure(current && current.updatedAt===task.updatedAt && current.revision===task.revision &&
        current.done===task.done,'Список изменился. Обновите выбор и повторите.');
      if (patch.category) ensure(data.categories.some(c=>c.id===patch.category),'Категория удалена.');
      if (part) touched.add(part);
      if (action==='trash') {
        trashRecord(tx,current,data.series,false);
        if (part) part.exceptions[original]=null;
        else store.delete(task.id);
        continue;
      }
      const next={...current,...patch,updatedAt:now};
      ensure(validDue(next),'Проверьте дату переноса.');
      if (action==='resume') {
        next.position=position++;
        if (part) part.positions[original]=next.position;
      }
      if (part) part.exceptions[original]=cleanInstance(next);
      else store.put(next);
    }
    for(const part of touched) {
      part.revision++;
      tx.objectStore('series').put(part);
    }
    state.version++;
    state.changes+=changes.length;
    return before;
  });
}
byId('mass-apply').onclick=async()=>{
  if (saving) return;
  const {changes,action}=planBulk();
  if (!changes.length) return;
  if (action==='trash' && !confirm('Переместить в корзину задач: '+changes.length+'?')) return;
  saving=true;
  try {
    const before=await writeBulk(changes,action);
    exitSelection();
    await refresh();
    feedback('Изменено задач: '+changes.length,before);
  } catch(error) {
    byId('mass-error').textContent=error instanceof CopyError ? error.message:storageError(error);
  } finally { saving=false; }
};

function allGroups(items) {
  const pins=items.filter(t=>t.pinned && !t.done);
  if (!pins.length) return [['',items]];
  return [['Закреплённые',pins],['Остальные',items.filter(t=>!t.pinned && !t.done)],['Выполненные',items.filter(t=>t.done)]];
}
let appendRows;
function loadNearEnd() {
  if (appendRows && list.getBoundingClientRect().bottom < innerHeight + 900) appendRows();
}
window.addEventListener('scroll',loadNearEnd,{passive:true});
window.addEventListener('resize',loadNearEnd);
list.addEventListener('focusin',loadNearEnd);

function render() {
  if (drag) return;
  const now = new Date();
  const all = page === 'all';
  const searching = page === 'search';
  byId('search-open').hidden = byId('manage').hidden = searching;
  byId('search-panel').hidden = !searching;
  byId('search-close').hidden = !searching;
  if (searching) byId('section-title').textContent = 'Поиск';
  for (const tab of tabs) {
    if (page === tab.dataset.page) {
      tab.setAttribute('aria-current', 'page');
      byId('section-title').textContent = tab.textContent.trim();
    } else tab.removeAttribute('aria-current');
  }
  document.querySelector('.tools').hidden = !all;
  byId('count').hidden = !all;
  const itemsForPage = expand(tasks, seriesList, searching ? 'all' : page, now);
  if (searching && returnState.page === 'calendar') {
    const ids = new Set(itemsForPage.map(t => t.id));
    for (const task of expand(tasks, seriesList, 'calendar', now)) {
      if (task.date === selectedDay && !ids.has(task.id)) itemsForPage.push(task);
    }
  }
  const active = itemsForPage.filter(task => !task.done);
  byId('count').textContent = activeLabel(active.length);
  const filtered = updateControls();
  const source = all && view.sort === 'manual' ? manualOrder(itemsForPage) : itemsForPage;
  byId('daily').hidden = page !== 'daily';
  const calendar = page === 'calendar';
  byId('calendar').hidden = !calendar;
  if (calendar) drawCalendar(itemsForPage, now);
  const groups = searching ? searchGroups(itemsForPage) : all ? allGroups(visibleTasks(source, view, now))
    : dayGroups(itemsForPage, calendar ? selectedDay : dayKey(now), now, page === 'daily');
  if (!all) for (const [label,items] of groups) {
    if (calendar && label==='По времени') continue;
    items.sort((a,b)=>Number(!!b.pinned && !b.done)-Number(!!a.pinned && !a.done));
  }
  const pinnedCount=active.filter(t=>t.pinned).length;
  const visible = groups.flatMap(group => group[1]);
  byId('free').hidden = !!visible.length;
  byId('empty').hidden = searching || calendar || visible.length > 0 || (all && !!filtered);
  byId('no-match').hidden = !all || !filtered || visible.length > 0;
  const context=JSON.stringify([page,view,selectedDay,mode,query.value,folded.has(page),dayKey(now)]);
  if(context!==selectionContext) exitSelection();
  selectionContext=context;
  displayed=new Map();
  for (const [,items,collapsible] of groups) {
    if (!collapsible || !folded.has(page)) for(const item of items) displayed.set(item.id,item);
  }
  for(const id of selectedTasks) if(!displayed.has(id)) selectedTasks.delete(id);
  if(!displayed.size) exitSelection();
  selectionState();
  const categoryById=new Map(categories.map(c=>[c.id,c]));
  function* cards() {
    for (const [label, items, collapsible] of groups) {
      if (!items.length) continue;
      if (label) yield groupHeading(label, items.length, collapsible);
      if (collapsible && folded.has(page)) continue;
      for (const item of items) yield taskRow(item);
    }
  }
  const pending=cards();
  function append(count=50) {
    const fragment=document.createDocumentFragment();
    for (let i=0;i<count;i++) {
      const {value,done}=pending.next();
      if (done) { appendRows=null; break; }
      fragment.append(value);
      if (drag && value.dataset.id && !value.classList.contains('done') &&
          value.classList.contains('pinned')===drag.row.classList.contains('pinned')) drag.rows.push(value);
    }
    list.append(fragment);
  }
  const depth=scrollY;
  list.replaceChildren();
  appendRows=append;
  append(50+Math.ceil(depth/44));

  function taskRow(task) {
    const row = document.createElement('li');
    row.dataset.id = task.id;
    row.classList.toggle('done', task.done);
    const toggle = document.createElement('button');
    toggle.className = 'toggle';
    toggle.setAttribute('aria-pressed', String(task.done));
    toggle.setAttribute('aria-label', (task.done ? 'Вернуть в активные: ' : 'Выполнить: ') + task.title);
    toggle.addEventListener('click', () => {
      change(task, { ...task, done: !task.done, updatedAt: new Date().toISOString() });
    });

    const edit = document.createElement('button');
    edit.className = 'edit';
    if (task.pinned && !task.done) {
      row.classList.add('pinned');
      const icon=byId('pin').querySelector('svg').cloneNode(true);
      icon.classList.add('pin');
      edit.append(icon);
    }
    const priority = priorityOf(task);
    edit.setAttribute('aria-description', (task.pinned && !task.done ? 'Закреплено. ' : '') + priorities[priority]);
    if (priority !== 'none') {
      const dot = document.createElement('span');
      dot.className = 'priority-dot';
      dot.dataset.priority = priority;
      dot.setAttribute('aria-hidden', 'true');
      edit.append(dot);
    }
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = task.title;
    edit.append(name);
    if (task.seriesId) {
      const mark = document.createElement('span');
      mark.className = 'repeat-mark';
      mark.textContent = '↻';
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', 'Повторяется');
      edit.append(mark);
    }
    if (task.description) {
      const details = document.createElement('span');
      details.className = 'details';
      details.textContent = task.description;
      edit.append(details);
    }
    const meta = document.createElement('span');
    meta.className = 'task-meta';
    if (task.date) {
      const due = document.createElement('span');
      due.className = overdue(task, now) ? 'due late' : 'due';
      due.textContent = dueLabel(task, now);
      meta.append(due);
    }
    const cat = categoryById.get(task.category);
    if (cat) meta.append(tagFor(cat));
    if (meta.childElementCount) edit.append(meta);
    if (selecting) {
      const pick=document.createElement('button');
      pick.className='pick';
      pick.setAttribute('aria-label','Выбрать: '+task.title);
      const choose=()=>{
        if(selectedTasks.has(task.id)) selectedTasks.delete(task.id);
        else selectedTasks.add(task.id);
        paintSelection(row);
        selectionState();
      };
      edit.setAttribute('aria-label','Выбрать: '+task.title);
      pick.onclick=edit.onclick=choose;
      row.append(pick,edit);
      paintSelection(row);
      return row;
    }
    edit.addEventListener('click', () => openEditor(task));
    row.append(toggle, edit, quickButton(task));
    if (all && !task.done && (task.pinned ? pinnedCount : active.length-pinnedCount) > 1 && !filtered && view.sort === 'manual') {
      row.append(makeGrip(task, row));
    }
    return row;
  }
}

const repeat = byId('repeat');
const scope = byId('scope');
const unit = byId('unit');
const weekdays = byId('weekdays');
for (const day of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = day;
  button.onclick = () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  weekdays.append(button);
}

function syncRuleFields() {
  const single = editing?.seriesId && scope.value === 'one';
  const custom = repeat.value === 'custom';
  byId('repeat-panel').hidden = !!single;
  byId('repeat-label').textContent = 'Повтор · ' + repeat.selectedOptions[0].text.toLowerCase();
  byId('custom').hidden = !custom;
  byId('interval').disabled = !custom || !!single;
  weekdays.hidden = unit.value !== 'week';
  byId('until-wrap').hidden = !repeat.value;
  byId('until').disabled = !repeat.value || !!single;
}
scope.onchange = repeat.onchange = unit.onchange = syncRuleFields;

function loadRule(task) {
  const rule = seriesList.find(s => s.id === task?.seriesId)?.rule;
  byId('scope-wrap').hidden = !rule;
  scope.value = 'one';
  repeat.value = rule?.kind ?? '';
  unit.value = rule?.unit ?? 'day';
  byId('interval').value = rule?.interval ?? 1;
  byId('until').value = rule?.until ?? '';
  byId('repeat-panel').open = false;
  Array.from(weekdays.children).forEach((button, n) =>
    button.setAttribute('aria-pressed', String(rule?.days.includes(n) ?? false)));
  syncRuleFields();
}

function readRule() {
  const kind = repeat.value;
  if (!kind || (editing?.seriesId && scope.value === 'one')) return null;
  const key = dateField.value;
  if (!key) throw new Error('Для повторения укажите начальную дату в разделе «Срок».');
  const custom = kind === 'custom';
  const days = Array.from(weekdays.children).flatMap((b, i) => b.getAttribute('aria-pressed') === 'true' ? [i] : []);
  const existing = seriesList.find(s => s.id === editing?.seriesId);
  const same = existing && existing.rule.kind === kind && key === editing.original;
  const weekday = (localDay(key).getDay() + 6) % 7;
  const rule = {
    kind, until:byId('until').value, interval:custom ? Number(byId('interval').value) : 1,
    unit:custom ? unit.value : kind === 'work' ? 'week' : kind,
    days:kind === 'work' ? [0,1,2,3,4] : custom ? days : same ? existing.rule.days : [weekday]
  };
  if (!validRule(rule)) throw new Error('Укажите целый интервал от 1 до 9999 и выберите дни недели для недельного повтора.');
  if (!datesFor({anchor:key,from:key,rule}, key, '9999-12-31').next().value) {
    throw new Error('До даты окончания нет подходящего дня. Проверьте даты повторения.');
  }
  const sample={anchor:key,from:key,rule};
  let count=0;
  for (const day of datesFor(sample,key,dayKey(new Date()))) {
    if (++count>99999) throw new Error('Слишком много повторений. Выберите более позднее начало серии.');
  }
  return rule;
}
function openEditor(task) {
  if (saving) return;
  editing = task;
  byId('editor-title').textContent = task ? 'Изменить задачу' : 'Новая задача';
  byId('save').textContent = task ? 'Сохранить' : 'Добавить';
  byId('delete').hidden = !task;
  byId('error').hidden = true;
  title.value = task?.title ?? '';
  title.setCustomValidity('');
  description.value = task?.description ?? '';
  byId('task-form').elements.priority.value = priorityOf(task);
  dateField.value = task ? task.date || '' : page === 'daily' ? dayKey(new Date()) : page === 'calendar' ? selectedDay : '';
  timeField.value = task?.time ?? '';
  byId('schedule').open = false;
  updateDue();
  fillCategories(category, task?.category);
  loadRule(task);
  editor.showModal();
  editor.scrollTop = 0;
  title.focus();
}

let database;

function validDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

function validTask(task) {
  return task && validDue(task) && typeof task.id === 'string' && /^[a-f0-9]{32}$/.test(task.id)
    && typeof task.title === 'string' && task.title.length <= 160 && task.title.trim() !== ''
    && typeof task.description === 'string' && task.description.length <= 3000
    && (task.priority === undefined || (typeof task.priority === 'string' && Object.hasOwn(priorities, task.priority)))
    && typeof task.done === 'boolean' && validDate(task.createdAt) && validDate(task.updatedAt);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mobile-tm', 4);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) request.result.createObjectStore('tasks', { keyPath: 'id' });
      if (event.oldVersion < 2) request.result.createObjectStore('categories', { keyPath: 'id' });
      if (event.oldVersion < 3) request.result.createObjectStore('series', { keyPath: 'id' });
      if (event.oldVersion < 4) {
        for (const name of ['trash','marks','meta']) request.result.createObjectStore(name, {keyPath:'id'});
        request.transaction.objectStore('meta').add({id:'state', prefs:{view,mode,theme:'light',density:'normal'},
          since:Date.now(), changes:0, last:0, dismissed:0, version:0});
      }
    };
    request.onblocked = () => {
      byId('warning').textContent = 'Закройте другие вкладки Mobile TM для завершения обновления.';
      byId('warning').hidden = false;
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

function access(previous, next, cat, move, rule, future) {
  return new Promise((resolve, reject) => {
    const writing = !!(previous || next || cat || move);
    const transaction = database.transaction(['tasks','categories','series','meta','trash','marks'], writing ? 'readwrite' : 'readonly');
    const meta = transaction.objectStore('meta');
    const state = meta.get('state');
    if (writing) state.onsuccess = () => {
      const value = state.result;
      if (cat?.remove && value.prefs.view.group===cat.id) value.prefs.view.group='';
      value.changes++;
      value.version++;
      meta.put(value);
    };
    const schedules = transaction.objectStore('series');
    let series;
    const groups = transaction.objectStore('categories');
    let groupList;
    const store = transaction.objectStore('tasks');
    let result;
    let conflict = false;
    let overlap = false;
    function readAll() {
      const query = schedules.getAll();
      query.onsuccess = () => {
        series = query.result;
        if (!series.every(s => validRule(s.rule) && validTask(s.template)
          && validDue({date:s.anchor}) && validDue({date:s.from}))) transaction.abort();
      };
      const groupRequest = groups.getAll();
      groupRequest.onsuccess = () => {
        groupList = groupRequest.result;
        if (!groupList.every(c => /^[a-f0-9]{32}$/.test(c.id) && typeof c.name === 'string'
          && c.name.trim() && c.name.length <= 40 && /^#[a-f0-9]{6}$/i.test(c.color))) transaction.abort();
        else if (next?.category && !groupList.some(c => c.id === next.category)) transaction.abort();
      };
      const request = store.getAll();
      request.onsuccess = () => {
        result = request.result;
        if (!result.every(validTask)) transaction.abort();
      };
    }
    transaction.onabort = () => reject(overlap ? new Error('overlap') : conflict ? new Error('conflict') : transaction.error || new Error('storage'));
    transaction.oncomplete = () => {
      if (!writing) {
        view = state.result.prefs.view;
        mode = state.result.prefs.mode;
        applyAppearance(state.result.prefs);
      }
      seriesList = series;
      categories = groupList.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      tasks = result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      resolve();
    };
    function appendActive() {
      const all = store.getAll();
      all.onsuccess = () => {
        const last = lastPosition(all.result);
        const record = { ...next, position: last + 1 };
        if (previous) store.put(record);
        else store.add(record);
        readAll();
      };
    }
    function lastPosition(records) {
      let max = records.reduce((value,t) => Math.max(value,t.position ?? -1), -1);
      for (const s of series) {
        max = Math.max(max, s.template.position ?? -1);
        for (const n of Object.values(s.positions)) max = Math.max(max, n);
      }
      return max;
    }

    if (!writing) {
      readAll();
      return;
    }
    const initial = schedules.getAll();
    initial.onsuccess = () => {
      series = initial.result;
      applyChanges();
    };
    function applyChanges() {
    if (previous?.seriesId || rule) {
      const all = store.getAll();
      all.onsuccess = () => {
        try {
          if (previous && !previous.seriesId && !all.result.some(t => t.id === previous.id && t.updatedAt === previous.updatedAt)) {
            throw new Error('conflict');
          }
          if (!next) trashRecord(transaction,previous,series,future);
          if (previous && !previous.seriesId && rule) markDeleted(transaction,'tasks/'+previous.id);
          if (previous?.seriesId && future && next) markDeleted(transaction,'series/'+series.find(s=>s.id===previous.seriesId).family);
          writeSeries({previous, next, rule, future, series, store, schedules, position:lastPosition(all.result) + 1});
          readAll();
        } catch (error) {
          overlap = error.message==='overlap';
          conflict = error.message === 'conflict';
          transaction.abort();
        }
      };
    } else if (move) {
      const all = store.getAll();
      all.onsuccess = () => {
        const active = manualOrder(expand(all.result, series, 'all', new Date()).filter(t => !t.done));
        const pinned=!!active.find(t=>t.id===move.id)?.pinned;
        const group=active.filter(t=>!!t.pinned===pinned);
        if (group.length !== move.ids.length || group.some((t, i) => t.id !== move.ids[i])) {
          transaction.abort();
          return;
        }
        const records = new Map(active.map(t => [t.id, t]));
        let cursor=0;
        active.map(t=>!!t.pinned===pinned ? move.reordered[cursor++] : t.id).forEach((id, position) => {
          const item = records.get(id);
          if (item.seriesId) series.find(s => s.id === item.seriesId).positions[item.original] = position;
          else store.put({ ...item, position });
        });
        for (const s of series) schedules.put(s);
        readAll();
      };
    } else if (cat) {
      const { id, name, color } = cat;
      const existing = groups.get(id);
      existing.onsuccess = () => {
        if (cat.creating) groups.add({ id, name, color });
        else if (!existing.result || (cat.expected && canonical(cat.expected)!==canonical(existing.result))) {
          conflict=true;
          return transaction.abort();
        }
        else if (!cat.remove) groups.put({ id, name, color });
        else {
          groups.delete(id);
          markDeleted(transaction,'categories/'+id);
          for (const s of series) {
            let modified = false;
            for (const t of [s.template, ...Object.values(s.exceptions)]) {
              if (t?.category === id) {
                t.category = '';
                modified = true;
              }
            }
            if (modified) schedules.put({ ...s, revision:s.revision + 1 });
          }
          const all = store.getAll();
          all.onsuccess = () => {
            for (const task of all.result) {
              if (task.category === id) store.put({ ...task, category: '', updatedAt: new Date().toISOString() });
            }
            readAll();
          };
          return;
        }
        readAll();
      };
    } else if (previous) {
      const current = store.get(previous.id);
      current.onsuccess = () => {
        if (current.result?.updatedAt !== previous.updatedAt) {
          conflict = true;
          transaction.abort();
          return;
        }
        if (next && previous.done && !next.done) return appendActive();
        if (next) store.put({ ...next, position: current.result.position });
        else {
          trashRecord(transaction,current.result,series,false);
          store.delete(previous.id);
        }
        readAll();
      };
    } else {
      if (next) return appendActive();
      readAll();
    }
    }
  });
}

async function refresh() {
  const warning = byId('warning');
  try {
    if (!database) database = await openDatabase();
    try { await purgeExpired(); }
    catch (error) {
      await access();
      render();
      byId('add').disabled = false;
      notice(storageError(error),true,'warning');
      warning.hidden = false;
      return;
    }
    await access();
    render();
    warning.hidden = true;
    byId('add').disabled = false;
    await checkReminder();
  } catch {
    byId('empty').hidden = true;
    byId('add').disabled = true;
    warning.textContent = 'Не удалось прочитать задачи. Проверьте доступ к хранилищу и перезагрузите страницу.';
    warning.hidden = false;
  }
}

async function change(previous, next, rule = null, future = false) {
  if (saving) return;
  saving = true;
  const message = byId(editor.open ? 'error' : 'warning');
  message.hidden = true;
  try {
    const before = previous ? await snapshot() : null;
    await access(previous, next, null, null, rule, future);
    if (editor.open) editor.close();
    render();
    feedback(actionText(previous,next),before,next?.id);
  } catch (error) {
    if (error.message==='overlap') {
      message.textContent='Дата пересекается с предыдущей частью серии. Выберите более позднее начало.';
    } else if (error.message === 'conflict') {
      await refresh();
      message.textContent = 'Задача изменена в другой вкладке. Откройте её заново.';
    } else {
      message.textContent = storageError(error);
    }
    message.hidden = false;
  } finally {
    saving = false;
  }
}

byId('add').addEventListener('click', () => openEditor(null));
byId('close').addEventListener('click', () => {
  if (!saving) editor.close();
});
editor.addEventListener('cancel', event => {
  if (saving) event.preventDefault();
});
title.addEventListener('input', () => title.setCustomValidity(''));
byId('task-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = title.value.trim();
  if (!name || name.length > 160) {
    title.setCustomValidity('Введите название длиной от 1 до 160 символов.');
    title.reportValidity();
    return;
  }
  let rule;
  try { rule = readRule(); }
  catch (error) {
    byId('error').textContent = error.message;
    byId('error').hidden = false;
    byId('schedule').open = true;
    return;
  }
  const now = new Date().toISOString();
  const base = editing ?? {
    id: newId(),
    createdAt: now,
    priority: 'none',
    done: false
  };
  change(editing, {
    ...base,
    category: category.value,
    date: dateField.value,
    time: timeField.value,
    priority: event.currentTarget.elements.priority.value,
    title: name,
    description: description.value.trim(),
    updatedAt: now
  }, rule, scope.value === 'future');
});
byId('delete').addEventListener('click', () => {
  const future = scope.value === 'future';
  const message = future ? 'Переместить эту и последующие задачи в корзину? Выполненные сохранятся.' : 'Переместить задачу «' + editing?.title + '» в корзину?';
  if (editing && !saving && confirm(message)) {
    change(editing, null, null, future);
  }
});

tick();
byId('add').disabled = true;
window.addEventListener('DOMContentLoaded',refresh,{once:true});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && database && !saving) refresh();
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    const warning = byId('warning');
    warning.textContent = 'Не удалось подготовить офлайн-режим. Обновите страницу при наличии сети.';
    warning.hidden = false;
  });
}

function actionText(old, task) {
  if (!old) return 'Задача добавлена';
  if (!task) return 'Задача перемещена в корзину';
  if (!!old.pinned!==!!task.pinned) return task.pinned?'Задача закреплена':'Задача откреплена';
  if (old.done!==task.done) return task.done ? 'Задача выполнена' : 'Задача возвращена в активные';
  if (old.date!==task.date || old.time!==task.time) return 'Срок изменён';
  if (old.category!==task.category) return 'Категория изменена';
  if (priorityOf(old)!==priorityOf(task)) return 'Приоритет изменён';
  return 'Изменения сохранены';
}

const motion = matchMedia('(prefers-reduced-motion: reduce)');
function animateIn(node) {
  if (!motion.matches && node?.animate) node.animate([
    {opacity:.55,transform:'translateY(4px)'},{opacity:1,transform:'none'}
  ],{duration:160,easing:'ease-out'});
}

let undoAction;
let toastTimer;
function clearFeedback() {
  clearTimeout(toastTimer);
  undoAction=null;
  byId('toast').hidden=true;
}
function feedback(text,before=null,id='') {
  clearFeedback();
  const toast=byId('toast');
  const parent=Array.from(document.querySelectorAll('dialog[open]')).at(-1) || document.body;
  parent.append(toast);
  byId('feedback').textContent=text;
  byId('undo').hidden=!before;
  if (before) undoAction={before,expires:performance.now()+5000};
  toast.hidden=false;
  toastTimer=setTimeout(clearFeedback,before ? 5000 : 2200);
  animateIn((id && list.querySelector('[data-id="'+id+'"]')) || list);
}
byId('undo').onclick=async () => {
  if (!undoAction || saving || performance.now()>=undoAction.expires) return;
  const {before}=undoAction;
  clearFeedback();
  saving=true;
  try {
    await transact(stores,true,(_,state,tx)=>{
      ensure(state.version===before.state.version+1,'Данные изменились. Отмена недоступна.');
      trimExpired(before.data,Date.now());
      replaceStores(tx,before.data);
      state.version++;
      state.changes++;
    });
    await refresh();
    feedback('Действие отменено');
  } catch(error) {
    feedback(error instanceof CopyError ? error.message : storageError(error));
  } finally { saving=false; }
};

function fitKeyboard() {
  const area=window.visualViewport;
  if (!area || area.scale!==1) return;
  const bottom=Math.max(0,innerHeight-area.height-area.offsetTop);
  document.documentElement.style.setProperty('--keyboard',bottom+'px');
  document.documentElement.style.setProperty('--available',area.height+'px');
  const field=document.activeElement;
  if (field?.matches('input,textarea,select') && field.getBoundingClientRect().bottom>area.height+area.offsetTop) {
    field.scrollIntoView({block:'nearest'});
  }
}
window.visualViewport?.addEventListener('resize',fitKeyboard);
fitKeyboard();
