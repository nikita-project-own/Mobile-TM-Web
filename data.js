'use strict';

const settings = byId('settings');
byId('settings-open').onclick = () => {
  settings.showModal();
  settings.scrollTop = 0;
  notice('');
  showStorage();
  updateSettings();
};
byId('settings-close').onclick = () => settings.close();

const stores = ['tasks','categories','series','trash','marks'];
const dayMs = 86400000;
const formatId = 'MobileTM';
const maxBytes = 16 * 1024 * 1024;
const stamp = n => new Date(n).toLocaleString('ru-RU');

function notice(text, error = false, target = 'data-status') {
  const node = byId(target);
  node.textContent = text;
  node.classList.toggle('danger', error);
  if (node.closest('dialog')?.open) node.scrollIntoView({block:'nearest'});
}
function storageError(error) {
  return error?.name === 'QuotaExceededError' ? 'Недостаточно места. Изменения не сохранены.'
    : 'Не удалось выполнить операцию с хранилищем. Проверьте доступ и свободное место.';
}

function transact(names, write, action) {
  return new Promise((resolve,reject) => {
    const tx = database.transaction([...names,'meta'], write ? 'readwrite' : 'readonly');
    const meta = tx.objectStore('meta');
    const state = meta.get('state');
    const reads = names.map(name => [name, tx.objectStore(name).getAll()]);
    let result, failure;
    tx.onabort = () => reject(failure || tx.error);
    tx.oncomplete = () => resolve(result);
    (reads.at(-1)?.[1] || state).onsuccess = () => {
      try {
        const data = Object.fromEntries(reads.map(([key,req]) => [key,req.result]));
        data.prefs = state.result.prefs;
        result = action(data,state.result,tx);
        if (write) meta.put(state.result);
      } catch (error) {
        failure = error;
        try { tx.abort(); } catch { }
      }
    };
  });
}

function applyAppearance(prefs) {
  const theme=prefs.theme || 'light';
  document.documentElement.dataset.density = byId('density').value = prefs.density || 'normal';
  setAppearance(theme);
  byId('theme').value=theme;
  try { localStorage.setItem('mobile-tm-theme',theme); } catch { }
}
byId('density').onchange=byId('theme').onchange=event=>{
  applyAppearance({theme:byId('theme').value,density:byId('density').value});
  savePreferences(event ? [event.target.id] : ['theme','density']);
};

function savePreferences(keys=['sort',...filterIds,'mode','theme','density']) {
  const values={...view,mode,theme:byId('theme').value,density:byId('density').value};
  const checkGroup=keys.includes('group') && values.group && values.group!=='none';
  return transact(checkGroup ? ['categories'] : [],true,(data,state) => {
    const prefs=structuredClone(state.prefs);
    if (checkGroup && !data.categories.some(c=>c.id===values.group)) values.group='';
    for(const key of keys) {
      if(key==='sort' || filterIds.includes(key)) prefs.view[key]=values[key];
      else prefs[key]=values[key];
    }
    if (canonical(prefs)===canonical(state.prefs)) return;
    state.prefs = prefs;
    state.changes++;
    state.version++;
  }).catch(async error => {
    await refresh();
    notice(storageError(error),true,'warning');
    byId('warning').hidden = false;
  });
}

function snapshot() {
  return transact(stores,false,(data,state) => ({data,state}));
}

async function updateSettings() {
  try {
    const {state,data} = await snapshot();
    byId('bin-open').textContent = 'Открыть корзину · ' + data.trash.length;
    byId('undo-import').hidden = !(await checkpoint());
    const status = !state.last ? 'Копия ещё не создавалась' :
      state.changes ? 'Есть изменения после экспорта' : 'Изменений после экспорта нет';
    byId('backup-info').textContent = status + (state.last ? '\nПоследний экспорт: '+stamp(state.last) : '') +
      '\nИзменений: '+state.changes+' · Задач: '+expand(data.tasks,data.series,'all',new Date()).length;
  } catch (error) { notice(storageError(error),true); }
}

async function backupFile() {
  await purgeExpired();
  const {data,state} = await snapshot();
  const date = new Date();
  validateData(data);
  const json = JSON.stringify({format:formatId,formatVersion:1,schema:4,createdAt:date.toISOString(),data});
  const name = 'MobileTM_backup_' + dayKey(date) + '_' + two(date.getHours()) + two(date.getMinutes()) + '.json';
  const file = new File([json],name,{type:'application/json'});
  if (file.size > maxBytes) throw new RangeError('Копия превышает лимит 16 МБ.');
  return {file,version:state.version,time:date.getTime()};
}

async function exportData(share = false) {
  try {
    const {file,version,time} = await backupFile();
    if (share) {
      if (!navigator.canShare?.({files:[file]})) throw new Error('share');
      await navigator.share({files:[file]});
    } else {
      const link = document.createElement('a');
      link.download = file.name;
      link.href = URL.createObjectURL(file);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href),60000);
    }
    await transact([],true,(_,state) => {
      if (state.last > time) return;
      state.last = time;
      state.changes = Math.max(0,state.version-version);
      state.dismissed = 0;
    });
    await updateSettings();
    await checkReminder();
    notice('Копия сформирована. Проверьте файл в выбранном месте сохранения.',false,preview.open ? 'preview-status' : 'data-status');
  } catch (error) {
    notice(error.name === 'AbortError' ? 'Отправка отменена.' : error instanceof RangeError || error instanceof CopyError ? error.message
      : share ? 'Не удалось поделиться файлом. Сохраните его через браузер.' : storageError(error),true,preview.open?'preview-status':'data-status');
  }
}
byId('export').onclick = () => exportData();
byId('share').onclick = () => exportData(true);
try {
  byId('share').hidden = !navigator.share || !navigator.canShare?.({files:[new File(['{}'],'MobileTM.json',{type:'application/json'})]});
} catch { byId('share').hidden = true; }

class CopyError extends Error {}
function ensure(ok, message = 'В копии есть некорректные данные или нарушены связи записей.') {
  if (!ok) throw new CopyError(message);
}
const isId = v => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
const isDay = v => typeof v === 'string' && v >= '0001-01-01' && validDue({date:v});
const integer = v => Number.isSafeInteger(v) && v >= 0 && v < 1e12;
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
function shape(obj, allowed) {
  ensure(plain(obj) && Object.keys(obj).every(k => allowed.includes(k)));
}
const taskFields = ['pinned','title','description','done','priority','date','time','category','createdAt','updatedAt','position'];
function validateTask(t, cats, embedded = false) {
  ensure(t.pinned===undefined || typeof t.pinned==='boolean');
  shape(t,embedded ? taskFields : ['id',...taskFields]);
  ensure(validTask(embedded ? {...t,id:'0'.repeat(32)} : t));
  ensure((t.position === undefined || integer(t.position)) && (!t.date || isDay(t.date)));
  ensure(t.category === undefined || t.category === '' || (isId(t.category) && (!cats || cats.has(t.category))));
}

function validateSeries(s, cats, budget) {
  shape(s,['id','template','family','segment','revision','from','anchor','stop','rule','exceptions','positions']);
  ensure(isId(s.id) && isId(s.family) && integer(s.segment) && integer(s.revision));
  validateTask(s.template,cats);
  ensure(!s.template.pinned && s.template.id === s.id && !s.template.done && isDay(s.from) && isDay(s.anchor) && s.from>=s.anchor);
  ensure(s.stop === undefined || (isDay(s.stop) && s.stop>=s.from));
  ensure(s.template.date===s.from && (s.segment!==0 || s.family===s.id));
  const r = s.rule;
  shape(r,['kind','unit','interval','until','days']);
  ensure(validRule(r) && (r.until === '' || (isDay(r.until) && r.until>=s.from)));
  ensure(r.days.length<=7 && r.days.every((n,i) => !i || n>r.days[i-1]));
  if (r.kind !== 'custom') {
    ensure(r.interval===1 && (r.kind==='work' ? r.unit==='week' && r.days.join() === '0,1,2,3,4' : r.kind===r.unit));
    if (r.kind==='week') ensure(r.days.length===1);
  }
  ensure(plain(s.exceptions) && plain(s.positions));
  const keys=Object.keys(s.exceptions);
  budget.left -= keys.length + Object.keys(s.positions).length;
  ensure(budget.left>=0,'Слишком много записей.');
  for (const date of keys) {
    const t=s.exceptions[date];
    ensure(isDay(date));
    if (t !== null) {
      ensure(datesFor(s,date,date).next().value===date);
      validateTask(t,cats,true);
    }
  }
  for (const [date,n] of Object.entries(s.positions)) ensure(isDay(date) && integer(n));

  const end = [s.stop,r.until,dayKey(new Date())].filter(Boolean).sort()[0];
  for (const key of datesFor(s,s.from,end)) ensure(--budget.left >= 0,'Слишком много повторений.');
}

function validateData(data) {
  shape(data,[...stores,'prefs']);
  const budget = {left:100000};
  const ids = new Set();
  for (const name of stores) {
    ensure(Array.isArray(data[name]));
    budget.left -= data[name].length;
    ensure(budget.left>=0,'Слишком много записей.');
    for (const item of data[name]) {
      ensure(isId(item?.id) && !ids.has(item.id),'Неверный или повторяющийся идентификатор.');
      ids.add(item.id);
    }
  }
  const cats = new Set();
  for (const c of data.categories) {
    shape(c,['id','name','color']);
    ensure(typeof c.name==='string' && c.name.trim() && c.name.length<=40 && typeof c.color==='string' && /^#[a-f0-9]{6}$/i.test(c.color));
    cats.add(c.id);
  }
  for (const t of data.tasks) validateTask(t,cats);
  const segments = new Set();
  for (const s of data.series) {
    validateSeries(s,cats,budget);
    const key = s.family + ':' + s.segment;
    ensure(!segments.has(key));
    segments.add(key);
  }
  const previousSegment = new Map();
  for (const s of data.series.slice().sort((x,y)=>x.segment-y.segment)) {
    const prior = previousSegment.get(s.family);
    ensure(!prior || (prior.stop && prior.stop < s.from),'Пересекаются участки повторяющейся серии.');
    previousSegment.set(s.family,s);
  }
  validateBin(data,budget);
  ensure(budget.left>=0,'Слишком много записей.');
  shape(data.prefs,['view','mode','theme','density']);
  ensure(data.prefs.density===undefined || ['normal','compact'].includes(data.prefs.density));
  ensure(data.prefs.theme===undefined || ['light','dark'].includes(data.prefs.theme));
  ensure(['day','week','month'].includes(data.prefs.mode));
  const options = data.prefs.view;
  shape(options,['sort',...filterIds]);
  ensure(['','none'].includes(options.group) || cats.has(options.group));
  for (const key of ['status','level','due','sort']) {
    ensure(Array.from((key==='sort' ? sort : filter(key)).options).some(o => o.value===options[key]));
  }
  return data;
}

async function parseBackup(file) {
  ensure(file.size>0 && file.size<=maxBytes,'Выберите непустой файл до 16 МБ.');
  let copy;
  try {
    const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    copy = JSON.parse(text);
  } catch { throw new CopyError('Не удалось прочитать JSON. Проверьте файл.'); }
  shape(copy,['format','formatVersion','schema','createdAt','data']);
  ensure(copy.format===formatId && copy.formatVersion===1 && copy.schema===4,'Неподдерживаемый формат или версия копии.');
  ensure(validDate(copy.createdAt));
  validateData(copy.data);
  trimExpired(copy.data,Date.now());
  return copy;
}

function counts(data) {
  const list = expand(data.tasks,data.series,'all',new Date());
  const done = list.filter(t=>t.done).length;
  return 'Активные: ' + (list.length-done) + ' · Выполненные: ' + done +
    '\nКатегории: ' + data.categories.length + ' · Серии: ' + new Set(data.series.map(s=>s.family)).size +
    '\nВ корзине: ' + data.trash.length;
}

const preview = byId('preview');
const restoreMode = byId('restore-mode');
let pendingCopy;

function checkpoint() {
  return new Promise((resolve,reject) => {
    const request = database.transaction('meta').objectStore('meta').get('undo');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function hasSpace(data) {
  try {
    const {usage,quota} = await navigator.storage.estimate();
    return quota-usage > 4*JSON.stringify(data).length + 2*maxBytes;
  } catch { return false; }
}

function replaceStores(tx, data) {
  for (const name of stores) {
    const store = tx.objectStore(name);
    store.clear();
    for (const record of data[name]) store.add(record);
  }
}

function commitData(data, expected, keep) {
  trimExpired(data,Date.now());
  validateData(data);
  return transact(stores,true,(original,state,tx) => {
    ensure(expected===state.version,'Данные изменились. Откройте копию заново.');
    const meta = tx.objectStore('meta');
    if (keep) meta.put({id:'undo',data:original,createdAt:new Date().toISOString()});
    else meta.delete('undo');
    replaceStores(tx,data);
    state.prefs = data.prefs;
    state.version++;
    state.changes++;
  });
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (plain(value)) return '{' + Object.keys(value).sort().map(k => JSON.stringify(k)+':'+canonical(value[k])).join(',') + '}';
  return JSON.stringify(value);
}

function groupsOf(data) {
  const groups = new Map();
  for (const name of stores) {
    for (const item of data[name]) {
      const key = name + '/' + (name==='series' ? item.family : item.id);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(item);
    }
  }
  groups.set('prefs',[data.prefs]);
  return groups;
}
function mergePlan(local, incoming, choices = new Set()) {
  const groups = groupsOf(local);
  const conflicts = [];
  let added=0, same=0, skipped=0;
  const deleted = new Set(local.marks.map(m => m.target));
  for (const t of local.trash) {
    if (t.kind==='task') deleted.add('tasks/'+t.task.id);
    else deleted.add('series/'+t.parts[0].family);
  }
  for (const [key, records] of groupsOf(incoming)) {
    const current = groups.get(key);
    if (current && canonical(current)===canonical(records)) {
      same++;
      continue;
    }
    if (!current && deleted.has(key)) {
      skipped++;
      continue;
    }
    if (!current) {
      groups.set(key,records);
      added++;
    }
    else {
      conflicts.push({key,current,records});
      if (choices.has(key)) groups.set(key,records);
      else skipped++;
    }
  }
  const data = Object.fromEntries(stores.map(name => [name,[]]));
  for (const [key,records] of groups) {
    if (key==='prefs') data.prefs=records[0];
    else data[key.split('/')[0]].push(...records);
  }
  let blocked = '';
  try { validateData(data); }
  catch { blocked = 'Связанные записи несовместимы. Проверьте выбор категорий, задач и серий. Объединение заблокировано.'; }
  return {data,added,same,skipped,conflicts,blocked};
}
function conflictName(item) {
  return item.title || item.name || item.template?.title || item.task?.title || 'Настройки списка и календаря';
}
function drawPlan(rebuild = true) {
  const merge = restoreMode.value==='merge';
  const pending = pendingCopy;
  byId('merge-panel').hidden = !merge;
  byId('replace-note').hidden = merge;
  byId('apply-import').textContent = merge ? 'Объединить данные' : 'Заменить данные';
  byId('apply-import').disabled = false;
  if (!merge) return;
  const plan = mergePlan(pending.local.data,pending.copy.data,pending.choices);
  pending.plan = plan;
  byId('apply-import').disabled = !!plan.blocked;
  byId('merge-summary').textContent = 'Новые: '+plan.added+' · Совпадают: '+plan.same+
    '\nКонфликты: '+plan.conflicts.length+' · Пропускаются: '+plan.skipped+
    '\nСвязанные части серии учитываются вместе. По умолчанию остаются локальные данные.\n'+plan.blocked;
  if (!rebuild) return;
  const box = byId('conflicts');
  box.replaceChildren();
  for (const {key,current,records} of plan.conflicts) {
    const label = document.createElement('label');
    label.textContent = conflictName(current[0]) + ' → ' + conflictName(records[0]) + ' · ' + key.slice(-6);
    const choice = document.createElement('select');
    choice.add(new Option('Оставить текущую версию','local'));
    choice.add(new Option('Взять из копии','file'));
    choice.value = pending.choices.has(key) ? 'file' : 'local';
    choice.onchange = () => {
      if (choice.value==='file') pending.choices.add(key);
      else pending.choices.delete(key);
      drawPlan(false);
    };
    label.append(choice);
    box.append(label);
  }
}
restoreMode.onchange = () => drawPlan();
async function review(copy) {
  trimExpired(copy.data,Date.now());
  const local = await snapshot();
  const keep = await hasSpace(local.data);
  pendingCopy = {copy,local,keep,choices:new Set()};
  byId('summary').textContent = 'Копия от ' + stamp(copy.createdAt) + '\n' + counts(copy.data);
  restoreMode.value = 'full';
  drawPlan();
  byId('preview-status').textContent = keep ? 'Перед записью будет создана локальная точка возврата.' : 'Место для точки возврата не подтверждено. Сначала сохраните текущую копию.';
  preview.showModal();
}
byId('import').onclick = () => byId('backup-file').click();
byId('backup-file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try { await review(await parseBackup(file)); }
  catch (error) { notice(error instanceof CopyError ? error.message : 'Копия повреждена или недоступна.',true); }
};
byId('cancel-import').onclick = () => preview.close();
preview.onclose = () => {
  if (preview.open) return;
  pendingCopy = null;
  byId('conflicts').replaceChildren();
};
byId('save-before').onclick = () => exportData();
byId('undo-import').onclick = async () => {
  try { const undo = await checkpoint(); if (undo) await review(undo); }
  catch (error) { notice(storageError(error),true); }
};
byId('apply-import').onclick = async () => {
  const merge = restoreMode.value==='merge';
  if (!pendingCopy || saving || (merge && pendingCopy.plan.blocked)) return;
  if (!confirm(merge ? 'Применить выбранные изменения из копии?' : 'Заменить текущие данные содержимым копии?')) return;
  const {copy,local,keep} = pendingCopy;
  saving = true;
  try {
    const result = merge ? pendingCopy.plan.data : copy.data;
    if (!merge || canonical(result)!==canonical(local.data)) await commitData(result,local.state.version,keep);
    preview.close();
    await refresh();
    await updateSettings();
    notice(merge ? 'Объединение завершено.' : 'Восстановление завершено.');
  } catch (error) {
    notice(error instanceof CopyError ? error.message : storageError(error),true,'preview-status');
  } finally { saving = false; }
};
function intervalNumber(state, now) {
  return Math.max(0,Math.floor((now-(state.last || state.since))/(14*dayMs)));
}
function needsReminder(state, now) {
  return intervalNumber(state,now)>state.dismissed;
}
async function checkReminder() {
  if (!database) return;
  try {
    const shouldShow = await transact([],false,(_,state) => needsReminder(state,Date.now()));
    byId('reminder').hidden = !shouldShow;
  } catch { }
}
byId('dismiss').onclick = async () => {
  byId('reminder').hidden = true;
  try {
    await transact([],true,(_,state) => { state.dismissed = intervalNumber(state,Date.now()); });
  } catch (error) {
    byId('warning').hidden = false;
    notice(storageError(error),true,'warning');
  }
};
byId('remind-export').onclick = () => {
  byId('settings-open').click();
  exportData();
};
setInterval(() => { if (!document.hidden) checkReminder(); },60000);
const bin = byId('bin');
const lifetime = 7*dayMs;
function markDeleted(tx,target) {
  tx.objectStore('marks').add({id:newId(),target});
}

function trashRecord(tx,previous,series,future) {
  const item = {id:newId(),deleted:Date.now(),kind:'task',task:previous};
  if (previous.seriesId) {
    const part = series.find(s => s.id===previous.seriesId);
    item.kind = future ? 'future' : 'one';
    item.task = {...cleanInstance(previous),id:part.id};
    item.original = previous.original;
    item.parts = future ? structuredClone(series.filter(s => s.id===part.id ||
      (s.family===part.family && s.segment>part.segment))) : [{...part,exceptions:{},positions:{}}];
    if (future) {
      for (const s of item.parts) {
        for (const [key,t] of Object.entries(s.exceptions)) {
          if (t?.done && (s.id!==part.id || key>=item.original)) s.exceptions[key]=null;
        }
      }
    }
    markDeleted(tx,'series/'+part.family);
  } else markDeleted(tx,'tasks/'+previous.id);
  tx.objectStore('trash').add(item);
}

function validateBin(data,budget) {
  const targets = new Set();
  const live = new Set(data.tasks.map(t=>t.id));
  for (const mark of data.marks) {
    shape(mark,['id','target']);
    ensure(typeof mark.target==='string' && /^(tasks|categories|series|trash)\/[0-9a-f]{32}$/.test(mark.target));
  }
  for (const item of data.trash) {
    shape(item,['id','kind','deleted','task','original','parts']);
    ensure(Number.isSafeInteger(item.deleted) && item.deleted>0 && item.deleted<=Date.now()+60000);
    validateTask(item.task,null);
    if (item.kind==='task') {
      ensure(!live.has(item.task.id) && item.parts===undefined && item.original===undefined);
    } else {
      ensure(['one','future'].includes(item.kind) && isDay(item.original) && Array.isArray(item.parts));
      const head = item.parts.find(s=>s.id===item.task.id);
      ensure(head && new Set(item.parts.map(s=>s.id)).size===item.parts.length);
      ensure(new Set(item.parts.map(s=>s.segment)).size===item.parts.length);
      for (const part of item.parts) {
        validateSeries(part,null,budget);
        ensure(part.family===head.family && (part.id===head.id || (item.kind==='future' && part.segment>head.segment)));
      }
      ensure(datesFor(head,item.original,item.original).next().value===item.original);
    }
    const key = item.task.id + (item.original || '');
    ensure(!targets.has(key));
    targets.add(key);
  }
}

function trimExpired(data,now) {
  data.trash = data.trash.filter(item => {
    if (now-item.deleted < lifetime) return true;
    data.marks.push({id:newId(),target:'trash/'+item.id});
    return false;
  });
}

async function purgeExpired(now = Date.now()) {
  return transact(['trash','marks'],true,(data,state,tx) => {
    const expired = data.trash.filter(item=>now-item.deleted>=lifetime);
    for (const item of expired) {
      tx.objectStore('trash').delete(item.id);
      markDeleted(tx,'trash/'+item.id);
    }
    if (expired.length) {
      state.version++;
      state.changes++;
    }
    const meta = tx.objectStore('meta');
    const undo = meta.get('undo');
    undo.onsuccess = () => {
      if (undo.result?.data.trash.some(t=>now-t.deleted>=lifetime)) meta.delete('undo');
    };
    return expired.length;
  });
}

function nextPosition(data) {
  let max = -1;
  for (const t of data.tasks) max = Math.max(max,t.position ?? -1);
  for (const s of data.series) {
    max = Math.max(max,s.template.position ?? -1);
    for (const n of Object.values(s.positions)) max = Math.max(max,n);
  }
  return max+1;
}

function restoreItem(data,item,tx) {
  const cats = new Set(data.categories.map(c=>c.id));
  const clean = t => {
    if (t?.category && !cats.has(t.category)) t.category='';
    return t;
  };
  const t = clean(item.task);
  if (!t.done) t.position = nextPosition(data);
  const conflict = 'Задача или серия уже изменена. Восстановление остановлено, чтобы не создать дубликат.';
  if (item.kind==='task') {
    ensure(!data.tasks.some(other=>other.id===t.id),conflict);
    tx.objectStore('tasks').add(t);
    for (const m of data.marks) if (m.target==='tasks/'+t.id) tx.objectStore('marks').delete(m.id);
    return;
  }
  const head = item.parts.find(s=>s.id===t.id);
  const current = data.series.find(s=>s.id===head.id);
  const key = item.original;
  const schedules = tx.objectStore('series');
  if (item.kind==='one') {
    ensure(current && current.family===head.family && current.exceptions[key]===null &&
      datesFor(current,key,key).next().value===key,conflict);
    current.exceptions[key]=cleanInstance(t);
    if (!t.done) current.positions[key]=t.position;
    current.revision++;
    schedules.put(current);
    return;
  }
  ensure(!data.series.some(s=>s.family===head.family && s.segment>head.segment),conflict);
  if (key>head.from) {
    ensure(current && current.stop===dayKey(localDay(key),-1) && current.family===head.family
      && current.from===head.from && current.anchor===head.anchor && canonical(current.rule)===canonical(head.rule),conflict);
    for (const date of Object.keys(head.exceptions)) if (date<key) delete head.exceptions[date];
    for (const [date,value] of Object.entries(current.exceptions)) if (date<key) head.exceptions[date]=value;
    head.template=current.template;
    head.positions={...head.positions,...current.positions};
    head.revision=current.revision;
  } else ensure(!current,conflict);
  if (!t.done) head.positions[key]=t.position;
  for (const part of item.parts) {
    ensure(!data.series.some(s=>s.id===part.id && s!==current),conflict);
    clean(part.template);
    Object.values(part.exceptions).forEach(clean);
    part.revision++;
    schedules.put(part);
  }
}

async function changeBin(id,restore) {
  if (saving) return;
  if (!restore && !confirm(id ? 'Удалить окончательно? Вернуть из корзины будет нельзя.' : 'Окончательно удалить всё из корзины?')) return;
  saving=true;
  try {
    await transact(stores,true,(data,state,tx) => {
      const items = id ? data.trash.filter(t=>t.id===id) : data.trash;
      ensure(items.length,'Запись больше недоступна.');
      for (const item of items) {
        if (restore) {
          ensure(Date.now()-item.deleted<lifetime,'Срок хранения истёк.');
          restoreItem(data,item,tx);
        }
        tx.objectStore('trash').delete(item.id);
        markDeleted(tx,'trash/'+item.id);
      }
      tx.objectStore('meta').delete('undo');
      state.version++;
      state.changes++;
    });
    await refresh();
    await drawBin();
    await updateSettings();
    if (restore) feedback('Задача восстановлена');
    notice(restore ? 'Задача восстановлена.' : 'Удалено окончательно.',false,'bin-status');
  } catch (error) {
    notice(error instanceof CopyError ? error.message : storageError(error),true,'bin-status');
  } finally { saving=false; }
}
async function drawBin() {
  const items = await transact(['trash'],false,data=>data.trash);
  const list = byId('bin-list');
  list.replaceChildren();
  if (!items.length) list.textContent='Корзина пуста';
  byId('empty-bin').hidden=!items.length;
  for (const item of items.sort((a,b)=>b.deleted-a.deleted)) {
    const row=document.createElement('article');
    const name=document.createElement('strong');
    name.textContent=item.task.title + (item.kind==='future' ? ' · и последующие' : item.kind==='one' ? ' · повторение' : '');
    const info=document.createElement('p');
    const minutes=Math.max(0,Math.ceil((item.deleted+lifetime-Date.now())/60000));
    info.textContent='Удалено '+stamp(item.deleted)+'\nОсталось '+Math.floor(minutes/1440)+' дн. '+Math.floor(minutes%1440/60)+' ч. '+minutes%60+' мин.';
    const bar=document.createElement('div');
    bar.className='bar';
    for (const restore of [true,false]) {
      const button=document.createElement('button');
      button.textContent=restore ? 'Восстановить' : 'Удалить навсегда';
      if (!restore) button.className='danger';
      button.onclick=()=>changeBin(item.id,restore);
      bar.append(button);
    }
    row.append(name,info,bar);
    list.append(row);
  }
}
byId('bin-open').onclick = async () => {
  bin.showModal();
  notice('',false,'bin-status');
  try { await purgeExpired(); await drawBin(); }
  catch(error) { notice(storageError(error),true,'bin-status'); }
};
byId('empty-bin').onclick = () => changeBin(null,false);
byId('bin-close').onclick = () => bin.close();
setInterval(async () => {
  if (!database || document.hidden || saving) return;
  try {
    const count=await purgeExpired();
    if (bin.open) await drawBin();
    if (settings.open && count) await updateSettings();
  } catch(error) { notice(storageError(error),true,'bin-status'); }
},60000);
function bytesLabel(bytes) {
  const mb = bytes/1048576;
  return mb < 1 ? Math.ceil(bytes/1024)+' КБ' : mb.toLocaleString('ru-RU',{maximumFractionDigits:1})+' МБ';
}
async function showStorage(request = false, api = navigator.storage) {
  const button = byId('protect');
  const supported = typeof api?.persist === 'function' && typeof api?.persisted === 'function';
  button.disabled = true;
  let granted = false;
  let text = 'Функция не поддерживается браузером.';
  if (supported) {
    try {
      granted = request ? await api.persist() : await api.persisted();
      text = granted ? 'Постоянное хранилище предоставлено.' : 'Постоянное хранилище не предоставлено.';
    } catch {
      text = request ? 'Браузер не разрешил запрос. Приложение продолжает работать.' : 'Не удалось проверить статус хранилища.';
    }
  }
  button.disabled = !supported || granted;
  byId('persist-status').textContent = text;
  byId('usage').textContent = '';
  try {
    const {usage,quota} = await api.estimate();
    if (Number.isFinite(usage) && Number.isFinite(quota)) {
      byId('usage').textContent = 'Ориентировочно занято '+bytesLabel(usage)+' из '+bytesLabel(quota)+'.';
    }
  } catch { byId('usage').textContent = 'Оценка объёма недоступна.'; }
  return text;
}
byId('protect').onclick = () => showStorage(true);
