'use strict';

function ordinal(key) {
  return Date.parse(key + 'T00:00:00Z') / 86400000;
}

function validRule(rule) {
  return rule && ['day','week','month','year','work','custom'].includes(rule.kind)
    && ['day','week','month','year'].includes(rule.unit)
    && Number.isInteger(rule.interval) && rule.interval > 0 && rule.interval <= 9999
    && Array.isArray(rule.days) && rule.days.length<=7 && rule.days.every(n => Number.isInteger(n) && n >= 0 && n < 7)
    && (rule.unit !== 'week' || rule.days.length > 0)
    && (rule.until === '' || (rule.until && validDue({date:rule.until})));
}

function* datesFor(series, from, through) {
  const {anchor, rule} = series;
  const start = [from, series.from, anchor].sort().at(-1);
  const end = [through, rule.until || '9999-12-31', series.stop || '9999-12-31'].sort()[0];
  if (start > end) return;
  const origin = localDay(anchor);
  const step = rule.interval;
  if (rule.unit === 'week') {
    const monday = dayKey(origin, -(origin.getDay() + 6) % 7);
    const period = 7 * step;
    const first = Math.floor((ordinal(start) - ordinal(monday)) / period) * period;
    for (let i = first; i <= ordinal(end) - ordinal(monday); i += period) {
      for (const n of rule.days) {
        const key = dayKey(localDay(monday), i + n);
        if (key.length===10 && key >= start && key <= end) yield key;
      }
    }
  } else if (rule.unit === 'day') {
    const first = Math.ceil((ordinal(start) - ordinal(anchor)) / step) * step;
    const last = ordinal(end) - ordinal(anchor);
    for (let i = first; i <= last; i += step) yield dayKey(origin, i);
  } else {
    const months = rule.unit === 'year' ? 12 * step : step;
    const distance = key => (Number(key.slice(0,4)) - origin.getFullYear()) * 12
      + Number(key.slice(5,7)) - 1 - origin.getMonth();
    for (let i = Math.floor(distance(start) / months) * months; i <= distance(end); i += months) {
      const key = shiftMonth(anchor, i);
      if (key >= start && key <= end) yield key;
    }
  }
}

function instance(series, original) {
  const override = series.exceptions[original];
  if (override === null) return null;
  return {
    ...series.template, date:original, ...override,
    id:series.id + '-' + original, seriesId:series.id, original, revision:series.revision,
    position:series.positions[original] ?? series.template.position
  };
}

function expand(records, seriesList, screen, now) {
  const output = records.slice();
  const today = dayKey(now);
  const range = screen === 'calendar' ? calendarRange() : null;
  for (const item of seriesList) {
    const start = range ? range[0] : item.from;
    const end = range ? range.at(-1).length===10 ? range.at(-1) : '9999-12-31' : today;
    for (const key of datesFor(item, start, end)) {
      if (!Object.hasOwn(item.exceptions, key)) output.push(instance(item, key));
    }
    for (const [key, override] of Object.entries(item.exceptions)) {
      if (override) output.push(instance(item, key));
    }
    if (screen === 'all') {
      for (const key of datesFor(item, dayKey(now, 1), '9999-12-31')) {
        if (Object.hasOwn(item.exceptions, key)) continue;
        output.push(instance(item, key));
        break;
      }
    }
  }
  return output;
}

function cleanInstance(task) {
  const {original, seriesId, revision, id, ...fields} = task;
  return fields;
}

function writeSeries(context) {
  const {previous, next, rule, future, series, store, schedules, position} = context;
  let old;
  const exclusions = {};
  if (previous?.seriesId) {
    old = series.find(s => s.id === previous.seriesId);
    if (!old || old.revision !== previous.revision) throw new Error('conflict');
    const key = previous.original;
    old.revision++;
    if (!future) {
      old.exceptions[key] = next ? cleanInstance(next) : null;
      if (previous.done && next && !next.done) old.positions[key] = position;
      schedules.put(old);
      return;
    }
    const cutoff = rule && next.date < key ? next.date : key;
    if (rule && series.some(part=>part.family===old.family && part.segment<old.segment &&
        (!part.stop || part.stop>=cutoff))) throw new Error('overlap');
    old.stop = dayKey(localDay(cutoff), -1);
    const family = old.family ?? old.id;
    for (const part of series) {
      if (part !== old && ((part.family ?? part.id) !== family || part.segment <= old.segment)) continue;
      for (const [date, item] of Object.entries(part.exceptions)) {
        if (part === old && date < cutoff) continue;
        if (item?.done && !(part === old && date === key)) {
          store.add({...item, id:newId()});
          exclusions[date] = null;
        }
        if (item === null) exclusions[date] = null;
        delete part.exceptions[date];
      }
      if (part !== old) schedules.delete(part.id);
    }
    if (old.stop < old.from && !Object.values(old.exceptions).some(Boolean)) schedules.delete(old.id);
    else schedules.put(old);
    if (!next && previous.done) store.add({...cleanInstance(previous), id:newId()});
  } else if (previous) {
    store.delete(previous.id);
  }
  if (!next) return;
  const fields = cleanInstance(next);
  fields.position ??= position;
  if (!rule) {
    store.add({...fields, id:newId()});
    return;
  }
  const samePattern = old && previous.original === next.date
    && old.rule.unit === rule.unit && old.rule.interval === rule.interval;
  const id = newId();
  const template = {...fields, id, done:false, pinned:false};
  const entry = {id, template, rule, revision:1, from:next.date,
    family:old?.family ?? old?.id ?? id, segment:old ? (old.segment ?? 0) + 1 : 0,
    anchor:samePattern ? old.anchor : next.date, exceptions:exclusions, positions:{}};
  const first = datesFor(entry, next.date, '9999-12-31').next().value;
  if (!first) throw new Error('no-date');
  if (fields.done || fields.pinned) entry.exceptions[first] = {...fields, date:first};
  schedules.add(entry);
}
