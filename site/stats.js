(function (root) {
  'use strict';
  const dayMs = 86400000;
  const shift = (date, days) => new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
  const monday = date => shift(date, -((new Date(date).getUTCDay() + 6) % 7));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const currentSessionKinds = ['spécifique', 'longue', 'entretien'];
  const sessionKinds = [...currentSessionKinds, 'courte'];
  const durationReferenceApplies = (stage, policy) => policy != null && finite(stage?.totalSec) && stage.totalSec > policy.thresholdSec;
  const sum = values => {
    const known = values.filter(finite);
    return known.length ? known.reduce((total, value) => total + value, 0) : null;
  };
  const max = values => {
    const known = values.filter(finite);
    return known.length ? Math.max(...known) : null;
  };

  function filterPeriod(sessions, days, end) {
    return sessions.filter(session => session.date <= end && (!days || session.date >= shift(end, 1 - days)));
  }

  function totals(sessions) {
    return {
      count: sessions.length,
      blockKm: sum(sessions.map(session => session.blockKm)),
      blockKnown: sessions.filter(session => finite(session.blockKm)).length,
      blockEstimated: sessions.some(session => session.blockEstimated),
      runSec: sum(sessions.map(session => session.runSec)),
      runKnown: sessions.filter(session => finite(session.runSec)).length,
      totalRunSec: sum(sessions.map(session => session.totalRunSec)),
      totalRunKnown: sessions.filter(session => finite(session.totalRunSec)).length,
      totalRunKm: sum(sessions.map(session => session.totalRunKm)),
      totalRunKmKnown: sessions.filter(session => finite(session.totalRunKm)).length,
      distanceKm: sum(sessions.map(session => session.totalKm)),
      distanceKnown: sessions.filter(session => finite(session.totalKm)).length,
      distanceEstimated: sessions.some(session => session.totalEstimated),
      longest: max(sessions.map(session => session.longestRunSec)),
      reps: max(sessions.map(session => session.reps))
    };
  }

  function blockByKind(sessions) {
    return Object.fromEntries([...sessionKinds, 'non classée'].map(kind => {
      const entries = sessions.filter(session =>
        (sessionKinds.includes(session.sessionKind) ? session.sessionKind : 'non classée') === kind);
      return [kind, { count: entries.length, km: sum(entries.map(session => session.blockKm)),
        known: entries.filter(session => finite(session.blockKm)).length,
        estimated: entries.some(session => session.blockEstimated) }];
    }));
  }

  function groups(sessions, period) {
    const buckets = new Map();
    for (const session of sessions) {
      const key = period === 'week' ? monday(session.date) : session.date.slice(0, 7);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(session);
    }
    return [...buckets].sort(([first], [second]) => first.localeCompare(second))
      .map(([date, entries]) => ({
        date, ...totals(entries), ...(period === 'week' ? { blockByKind: blockByKind(entries) } : {})
      }));
  }

  function comparable(first, second) {
    if (first.id === second.id || !first.environment || first.environment !== second.environment) return false;
    return [first, second].every(session => session.speedMode === 'constante' &&
      [session.speed, session.runFormatSec, session.walkFormatSec].every(value => finite(value) && value > 0) &&
      Number.isInteger(session.reps) && session.reps > 0) &&
      ['speed', 'runFormatSec', 'walkFormatSec', 'reps'].every(key => first[key] === second[key]);
  }

  const api = { shift, monday, finite, sum, max, filterPeriod, totals, groups, comparable,
    currentSessionKinds, sessionKinds, durationReferenceApplies, blockByKind };
  if (typeof module !== 'undefined') module.exports = api;
  else root.dashboardStats = api;
})(globalThis);
