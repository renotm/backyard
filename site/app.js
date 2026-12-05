'use strict';

const $ = selector => document.querySelector(selector);
const stats = window.dashboardStats;
const main = $('#contenu');
const navigation = $('#navigation');
const titles = {
  accueil: 'Tableau de bord', paliers: 'Paliers', statistiques: 'Statistiques',
  historique: 'Historique', calendrier: 'Calendrier', methode: 'Méthodologie'
};
const today = new Date();
const todayIso = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'),
  String(today.getDate()).padStart(2, '0')].join('-');
const filters = { start: '', end: '', stage: '', type: '', environment: '' };
const charts = [];
let data;
let period = 0;
let month;
let selectedDay;
let compareId = '';
let lastRoute = '';

function node(tag, attrs = {}, ...items) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value != null) element.setAttribute(key, value);
  }
  element.append(...items.flat(Infinity).filter(item => item != null)
    .map(item => item instanceof Node ? item : document.createTextNode(item)));
  return element;
}

const numeric = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
const value = (input, unit = '') => stats.finite(input) ? `${numeric.format(input)}${unit ? ` ${unit}` : ''}` : input ?? '—';
const kilometers = (input, estimated = false) => `${estimated && stats.finite(input) ? '≈ ' : ''}${value(input, 'km')}`;
const repCount = session => session.reps == null ? '—' :
  `${session.reps} · ${session.repsDetected != null ? 'laps identifiés' : 'déclaration'}`;
const distanceNote = '≈ : distance estimée à partir du Garmin, imprécise sur tapis ; les cumuls peuvent inclure ces estimations.';
const bpm = input => value(stats.finite(input) ? Math.round(input) : null, 'bpm');
function duration(input) {
  if (!stats.finite(input)) return '—';
  const seconds = Math.round(input);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return [hours ? `${hours} h` : '', minutes || hours ? `${minutes} min` : '', rest || seconds === 0 ? `${rest} s` : ''].filter(Boolean).join(' ');
}
const clock = seconds => stats.finite(seconds) ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '—';
const dateLabel = (date, options = { dateStyle: 'medium' }) => date
  ? new Intl.DateTimeFormat('fr-FR', { ...options, timeZone: 'UTC' }).format(new Date(date.length === 7 ? `${date}-01` : date))
  : '—';
const section = (title, ...children) => node('section', { class: 'panel' }, node('h2', {}, title), children);
const intro = (title, lead) => node('div', { class: 'intro' },
  node('h1', {}, title), node('p', {}, lead));
const quiet = text => node('p', { class: 'quiet' }, text);
const unavailable = text => quiet(text ?? 'Données insuffisantes sur cette période.');
const fullDashboard = () => data.mode === 'local' || data.fullDashboard === true;
const link = session => node('a', { href: `#seance/${session.id}` }, dateLabel(session.date));
const facts = (rows, className = 'factlist') => node('dl', { class: className },
  rows.map(([label, detail]) => node('div', {}, node('dt', {}, label), node('dd', {}, detail ?? '—'))));
const coverage = (label, known, count) => `${label} (${known}/${count} séances renseignées)`;
function control(label, input, change) {
  input.dataset.control = label;
  input.addEventListener('change', () => {
    change(input.value);
    render();
    [...main.querySelectorAll('[data-control]')].find(item => item.dataset.control === label)?.focus();
  });
  return node('label', {}, label, input);
}
function select(label, entries, current, change) {
  const input = node('select', {}, entries.map(([id, name]) => node('option', { value: id }, name)));
  input.value = current;
  return control(label, input, change);
}
function button(text, click, attrs = {}) {
  const result = node('button', { type: 'button', ...attrs }, text);
  result.addEventListener('click', click);
  return result;
}
function table(label, columns, rows, highlight = () => false) {
  const region = node('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': label },
    node('table', {},
      node('thead', {}, node('tr', {}, columns.map(title => node('th', { scope: 'col' }, title)))),
      node('tbody', {}, rows.map((row, index) => node('tr', { class: highlight(index) ? 'active' : null },
        row.map(cell => node('td', {}, cell)))))));
  if (columns.length <= 6) return region;
  return node('div', { class: 'wide-table' },
    node('p', { class: 'table-hint' }, 'Fais défiler le tableau pour voir les autres colonnes.'), region);
}

const theme = getComputedStyle(document.documentElement);
const colors = ['--accent', '--series-secondary'].map(token => theme.getPropertyValue(token).trim());
function plot(title, labels, sets, options = {}) {
  const datasets = sets.map(([label, values], index) => ({
    label, data: values, backgroundColor: colors[index], borderColor: colors[index],
    borderWidth: 2, pointRadius: options.series ? 0 : 3, spanGaps: false,
    borderDash: options.type !== 'bar' && index > 0 ? [5, 3] : []
  }));
  if (!window.Chart || !datasets.some(set => set.data.some(point => stats.finite(point?.y ?? point)))) return unavailable();
  const canvas = node('canvas', { role: 'img', 'aria-label': title });
  const quietInk = theme.getPropertyValue('--quiet').trim();
  const grid = { grid: { color: theme.getPropertyValue('--line').trim() }, ticks: { color: quietInk } };
  const wrapper = node('div', { class: 'chart' }, canvas);
  requestAnimationFrame(() => {
    if (!canvas.isConnected) return;
    charts.push(new window.Chart(canvas, {
      type: options.type ?? 'line',
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: {
          legend: { position: 'bottom', align: 'start', labels: { color: quietInk, boxWidth: 14, boxHeight: 4, padding: 14 } },
          decimation: { enabled: true, algorithm: 'min-max' }
        },
        scales: {
          x: { ...grid, grid: { display: false }, ...(options.series
            ? { type: 'linear', ticks: { ...grid.ticks, callback: n => `${n} min` } } : {}) },
          y: options.score ? { ...grid, min: 0, max: 10 } : grid
        },
        parsing: options.series ? false : undefined
      }
    }));
  });
  return wrapper;
}

function planCard(plan) {
  if (!plan) return section('Prochaine séance', unavailable(fullDashboard() || data.enabled.plannedDates
    ? 'Aucune séance planifiée.' : 'Calendrier prévisionnel non publié.'));
  const phases = [['warm', 'Échauffement', plan.warmupSec],
    ...Array.from({ length: plan.reps }, () => [['run', 'Course', plan.runSec], ['walk', 'Récupération', plan.walkSec]]).flat(),
    ['cool', 'Retour au calme', plan.cooldownSec]];
  const timeline = node('div', { class: 'timeline', 'aria-hidden': 'true' }, phases.filter(phase => phase[2] > 0).map(([key, label, sec]) => {
    const segment = node('span', { class: key, title: `${label} · ${duration(sec)}` });
    segment.style.flexGrow = String(sec);
    return segment;
  }));
  const sheet = section('Prochaine séance',
    node('p', { class: 'plan-date' }, dateLabel(plan.date, { dateStyle: 'full' })),
    node('div', { class: 'prescription' },
      node('p', { class: 'prescription-label' }, 'Bloc · course / marche'),
      node('p', { class: 'prescription-value' }, `${plan.reps} × (${clock(plan.runSec)} + ${clock(plan.walkSec)})`)),
    plan.objective ? node('p', {}, plan.objective) : null,
    node('div', { class: 'phase-rail' }, timeline, node('div', { class: 'legend' },
      [['warm', 'Échauffement'], ['run', 'Course'], ['walk', 'Récupération'], ['cool', 'Retour au calme']]
        .map(([key, label]) => node('span', { class: `dot-${key}` }, label)))),
    facts([
      ['Échauffement', duration(plan.warmupSec)],
      ['Vitesse cible en course', value(plan.speed, 'km/h')], ['Retour au calme', duration(plan.cooldownSec)],
      ['Durée totale', duration(plan.totalSec)], ['Course dans le bloc', duration(plan.reps * plan.runSec)],
      ['Distance théorique du bloc', kilometers(plan.blockKm)]
    ]),
    plan.conditions ? node('p', { class: 'notice' }, plan.conditions) : null,
    plan.reason ? quiet(plan.reason) : null);
  sheet.classList.add('session-sheet');
  return sheet;
}

function home() {
  const stage = data.roadmap.find(item => item.active);
  const goal = data.roadmap.at(-1);
  const weekStart = stats.monday(todayIso);
  const week = stats.totals(data.sessions.filter(item => item.date >= weekStart && item.date <= stats.shift(weekStart, 6)));
  const all = data.aggregates?.overall ?? stats.totals(data.sessions);
  return [intro('Ton carnet Backyard', 'Des cycles faciles et réguliers. Une seule dimension progresse à la fois.'),
    node('div', { class: 'overview' }, planCard(data.next), node('div', { class: 'overview-summary stack' },
      section('Palier actuel', stage ? [
        node('p', { class: 'metric' }, `${stage.cycleMin} min par cycle`),
        node('p', { class: 'stage-status' }, stage.status),
        facts([['Course', duration(stage.runSec)], ['Récupération', duration(stage.walkSec)],
          ['Boucles cibles', stage.loops], ['Vitesse de référence', value(data.speed, 'km/h')],
          ['Volume cible du bloc', kilometers(stage.targetKm)]]),
        quiet(`Trajectoire : ${stage.cycleMin} → ${goal.cycleMin} min par cycle · ${kilometers(stage.targetKm)} → ${kilometers(goal.targetKm)} par bloc.`)
      ] : unavailable(fullDashboard() ? 'Palier actuel indéterminé.' : 'Progression personnelle non publiée.')),
      section('Charge d’entraînement', fullDashboard() || data.enabled.sessionSummaries ? [
        facts([
          ['Séances réalisées', all.count], ['Séances de la semaine', week.count],
          [coverage('Volume cumulé du bloc', all.blockKnown, all.count), kilometers(all.blockKm, all.blockEstimated)],
          [coverage('Volume du bloc cette semaine', week.blockKnown, week.count), kilometers(week.blockKm, week.blockEstimated)]
        ]), quiet(`Semaine du ${dateLabel(weekStart)} au ${dateLabel(stats.shift(weekStart, 6))}.`),
        all.blockEstimated ? quiet(distanceNote) : null
      ] : unavailable('Volumes et séances non publiés.')))),
    fullDashboard() && data.warnings.length ? node('div', { class: 'section' }, section('Points à vérifier',
      node('ul', {}, data.warnings.map(warning => node('li', {}, warning))))) : null];
}

function roadmap() {
  const stages = data.roadmap;
  const progress = fullDashboard() || data.enabled.stageProgress;
  const labels = stages.map(stage => `${stage.cycleMin} min`);
  return [intro('Paliers du programme', 'Cibles indicatives : seule une décision explicite valide un palier.'),
    node('div', { class: 'grid' },
      section('Durée prévue des cycles', plot('Durée des cycles par palier', labels, [['Cycle (min)', stages.map(s => s.cycleMin)]])),
      section('Volume cible du bloc', plot('Volume cible par palier', labels, [['Course (km)', stages.map(s => s.targetKm)]]))),
    node('div', { class: 'section' }, section('Tous les paliers',
      quiet('La durée de séance cible inclut l’échauffement et le retour au calme du programme.'),
      table('Paliers du programme', ['Cycle', 'Course', 'Marche', 'Boucles', 'Par boucle', 'Volume cible', 'Durée du bloc',
        'Séance cible', ...(progress ? ['Séances', 'Validation', 'Statut'] : [])],
      stages.map(stage => [
        `${stage.cycleMin} min${stage.active ? ' · actuel' : ''}`, clock(stage.runSec), clock(stage.walkSec),
        stage.loops, kilometers(stage.loopKm), kilometers(stage.targetKm), duration(stage.blockSec), duration(stage.totalSec),
        ...(progress ? [stage.count, dateLabel(stage.validation), stage.status] : [])
      ]), index => stages[index].active)))];
}

function groupTable(entries, name) {
  return table(name, ['Période', 'Séances', 'Volume du bloc', 'Distance totale', 'Course dans le bloc'], entries.map(row => [
    dateLabel(row.date, row.date.length === 7 ? { month: 'long', year: 'numeric' } : undefined), row.count,
    `${kilometers(row.blockKm, row.blockEstimated)} (${row.blockKnown}/${row.count})`, `${kilometers(row.distanceKm, row.distanceEstimated)} (${row.distanceKnown}/${row.count})`,
    `${duration(row.runSec)} (${row.runKnown}/${row.count})`
  ]));
}

function cumulative(sessions, key) {
  let total = 0;
  return sessions.map(session => {
    if (!stats.finite(session[key])) return null;
    total += session[key];
    return total;
  });
}

function statistics() {
  const heading = intro('Statistiques', 'Les valeurs manquantes restent inconnues ; les cumuls portent sur les séances renseignées.');
  if (!fullDashboard() && !data.enabled.sessionSummaries) return [heading, section('Accès restreint', unavailable('Statistiques personnelles non publiées.'))];
  const cutoff = [data.sessions[0]?.date, todayIso].filter(Boolean).sort().at(-1);
  const sessions = stats.filterPeriod(data.sessions, period, cutoff).reverse();
  const summary = stats.totals(sessions);
  const labels = sessions.map(session => dateLabel(session.date, { day: 'numeric', month: 'short' }));
  const knownWeeks = stats.groups(sessions, 'week');
  const weeks = [];
  const firstWeek = period ? stats.monday(stats.shift(cutoff, 1 - period)) : knownWeeks[0]?.date;
  for (let week = firstWeek; week && week <= stats.monday(cutoff); week = stats.shift(week, 7)) {
    weeks.push(knownWeeks.find(entry => entry.date === week) ?? { date: week, ...stats.totals([]) });
  }
  const months = stats.groups(sessions, 'month');
  const cardio = fullDashboard() ? section('Fréquence cardiaque par séance',
    plot('Fréquence cardiaque par séance', labels, [['FC moyenne estimée', sessions.map(s => s.heartAverage)],
      ['FC maximale', sessions.map(s => s.heartPeak)]]),
    quiet('Moyenne estimée par pondération des laps par leur durée. Détail par répétition et comparaison à format et vitesse identiques dans les fiches.')) : null;
  const feelings = fullDashboard() ? section('Ressenti et récupération',
    plot('Évolution des scores déclarés', labels, [['Difficulté déclarée (/10)', sessions.map(s => s.effortScore)]], { score: true }),
    sessions.length ? table('Ressenti', ['Séance', 'Difficulté', 'Respiration', 'Fatigue musculaire', 'J+1', 'J+2'],
      sessions.map(s => [link(s), s.effortScore == null ? s.feeling ?? '—' : `${value(s.effortScore)}/10${s.feeling ? ` · ${s.feeling}` : ''}`,
        s.breathing ?? '—', s.muscularFatigue ?? '—', s.j1 ?? '—', s.j2 ?? '—'])) : null) : null;
  return [heading, node('div', { class: 'stack' },
    section('Période', node('div', { class: 'filters' }, select('Afficher', [
      [0, 'Historique complet'], [7, '7 jours'], [30, '30 jours'], [90, '90 jours']
    ], period, input => { period = Number(input); })),
    quiet(`Période se terminant le ${dateLabel(cutoff)}.`),
    facts([['Fréquence · séances sélectionnées', summary.count],
      [coverage('Volume couru du bloc', summary.blockKnown, summary.count), kilometers(summary.blockKm, summary.blockEstimated)],
      [coverage('Distance totale, marche comprise', summary.distanceKnown, summary.count), kilometers(summary.distanceKm, summary.distanceEstimated)],
      [coverage('Temps couru dans le bloc', summary.runKnown, summary.count), duration(summary.runSec)],
      [coverage('Distance courue, hors bloc compris', summary.totalRunKmKnown, summary.count), kilometers(summary.totalRunKm)],
      [coverage('Temps couru, hors bloc compris', summary.totalRunKnown, summary.count), duration(summary.totalRunSec)],
      ['Phase de course la plus longue', duration(summary.longest)], ['Phases de course / boucles : maximum', value(summary.reps)]])),
    section('Distance par séance et cumul', plot('Distances par séance', labels,
      [['Bloc (km)', sessions.map(s => s.blockKm)], ['Séance totale (km)', sessions.map(s => s.totalKm)]], { type: 'bar' }),
    plot('Distances cumulées', labels, [['Bloc cumulé (km)', cumulative(sessions, 'blockKm')],
      ['Distance totale cumulée (km)', cumulative(sessions, 'totalKm')]]),
    sessions.length ? table('Distances par séance', ['Séance', 'Bloc', 'Totale'], sessions.map(s => [
      link(s), kilometers(s.blockKm, s.blockEstimated), kilometers(s.totalKm, s.totalEstimated)])) : null,
    summary.blockEstimated || summary.distanceEstimated ? quiet(distanceNote) : null),
    section('Volumes et fréquence par semaine', plot('Séances par semaine', weeks.map(row => dateLabel(row.date)),
      [['Séances', weeks.map(row => row.count)]], { type: 'bar' }), weeks.length ? groupTable(weeks, 'Statistiques hebdomadaires') : unavailable()),
    section('Volumes par mois', months.length ? groupTable(months, 'Statistiques mensuelles') : unavailable()),
    cardio, feelings)];
}

function history() {
  const heading = intro('Historique', 'Les séances réalisées, de la plus récente à la plus ancienne.');
  if (!fullDashboard() && !data.enabled.sessionSummaries) return [heading, section('Accès restreint', unavailable('Historique personnel non publié.'))];
  const input = (label, key) => control(label, node('input', { type: 'date', value: filters[key] }), val => { filters[key] = val; });
  const choices = (label, key, values) => select(label, [['', 'Tous'], ...values.map(val => [val, val])],
    filters[key], val => { filters[key] = val; });
  const unique = key => [...new Set(data.sessions.map(s => s[key]).filter(Boolean))].sort();
  const sessions = data.sessions.filter(s => (!filters.start || s.date >= filters.start) && (!filters.end || s.date <= filters.end) &&
    (!filters.stage || String(s.cycleMin) === filters.stage) && (!filters.type || s.type === filters.type) &&
    (!filters.environment || s.environment === filters.environment));
  return [heading, section('Séances réalisées', node('div', { class: 'filters' },
    input('Du', 'start'), input('Au', 'end'), choices('Palier (min)', 'stage', data.roadmap.map(s => s.cycleMin)),
    fullDashboard() ? [choices('Type', 'type', unique('type')), choices('Environnement', 'environment', unique('environment'))] : null),
  quiet(`${sessions.length} séance(s)`),
  sessions.length ? table('Historique des séances', ['Date', 'Palier', ...(fullDashboard() ? ['Type', 'Boucles prévues / phases réalisées', 'Vitesse déclarée'] : ['Phases de course / boucles']),
    'Durée totale', 'Temps couru · bloc', 'Distance bloc / totale', ...(fullDashboard() ? ['FC moyenne* / max', 'Ressenti', 'Récupération'] : [])],
  sessions.map(s => [
    link(s), value(s.cycleMin, 'min'),
    ...(fullDashboard() ? [`${s.type ?? 'Type inconnu'} · ${s.environment ?? 'environnement inconnu'}`, `${value(s.planned?.reps)} / ${repCount(s)}`,
      s.speedLabel ? `${s.speedLabel} km/h${s.speedMode ? ` · ${s.speedMode}` : ''}` : '—'] : [value(s.reps)]),
    duration(s.duration), duration(s.runSec), `${kilometers(s.blockKm, s.blockEstimated)} / ${kilometers(s.totalKm, s.totalEstimated)}`,
    ...(fullDashboard() ? [`${bpm(s.heartAverage)} / ${bpm(s.heartPeak)}`, s.feeling ?? '—',
      s.recoveryStatus ?? (s.j1 || s.j2 ? 'Renseignée, voir fiche' : 'Inconnue')] : [])
  ])) : unavailable('Aucune séance ne correspond aux filtres.'),
  fullDashboard() ? quiet('* FC moyenne estimée à partir des moyennes de laps pondérées par leur durée.') : null,
  sessions.some(s => s.blockEstimated || s.totalEstimated) ? quiet(distanceNote) : null)];
}

function sessionFacts(s) {
  return facts([
    ['Palier', value(s.cycleMin, 'min')], ['Phases de course / boucles', fullDashboard() ? repCount(s) : value(s.reps)],
    ['Durée totale', duration(s.duration)], ['Course dans le bloc', duration(s.runSec)],
    ['Volume couru du bloc', kilometers(s.blockKm, s.blockEstimated)],
    ['Distance totale de séance, marche comprise', kilometers(s.totalKm, s.totalEstimated)],
    ['Distance courue, hors bloc compris', kilometers(s.totalRunKm)], ['Temps couru, hors bloc compris', duration(s.totalRunSec)]
  ], 'factlist session-facts');
}

function repetitionChart(title, first, second) {
  const count = Math.max(first.loops.length, second?.loops.length ?? 0);
  const labels = Array.from({ length: count }, (_, index) => String(index + 1));
  const metric = session => Array.from({ length: count }, (_, index) => session.loops[index]?.effort.average ?? null);
  const sets = second ? [[dateLabel(first.date), metric(first)], [dateLabel(second.date), metric(second)]]
    : [['FC moyenne en course (bpm)', metric(first)], ['Baisse pendant la marche (bpm)', first.loops.map(loop => loop.recovery?.heartDrop ?? null)]];
  return plot(title, labels, sets);
}

function detail(id) {
  const s = data.sessions.find(session => session.id === id);
  const back = node('a', { href: '#historique', class: 'back-link' }, 'Retour à l’historique');
  if (!s) return [back, intro('Séance indisponible', 'Cette fiche n’est pas disponible.')];
  const header = intro(dateLabel(s.date, { dateStyle: 'full' }),
    fullDashboard() ? `${s.type ?? 'Type inconnu'} · ${s.environment ?? 'environnement inconnu'}` : 'Résumé public de la séance');
  if (!fullDashboard()) return [back, header, node('div', { class: 'section' }, section('En bref', sessionFacts(s),
    s.blockEstimated || s.totalEstimated ? quiet(distanceNote) : null))];
  const similar = data.sessions.filter(other => stats.comparable(s, other));
  const other = similar.find(item => item.id === compareId);
  const comparison = other ? [
    table('Séances comparées', ['Séance', 'Boucles', 'Volume du bloc', 'Temps couru', 'FC moyenne estimée', 'FC max', 'Ressenti'], [s, other].map(item =>
      [link(item), item.reps, kilometers(item.blockKm, item.blockEstimated), duration(item.runSec), bpm(item.heartAverage), bpm(item.heartPeak), item.feeling ?? '—'])),
    s.loopsConfirmed && other.loopsConfirmed ? repetitionChart('Comparaison de la fréquence cardiaque par boucle', s, other) :
      unavailable('Associations de laps non confirmées pour au moins une des séances.')
  ] : null;
  const planned = s.planned ?? {};
  const format = (run, walk) => run && walk ? `${clock(run)} / ${clock(walk)}` : '—';
  return [back, header, node('div', { class: 'stack section' },
    section('Prévu et réalisé', sessionFacts(s), table('Prévu et réalisé', ['Indicateur', 'Prévu ou proposé', 'Réalisé'], [
      ['Boucles / phases de course', value(planned.reps), repCount(s)],
      ['Course / récupération par cycle', format(planned.runSec, planned.walkSec), format(s.runFormatSec, s.walkFormatSec)],
      ['Vitesse', value(planned.speed, 'km/h'), s.speedLabel ? `${s.speedLabel} km/h${s.speedMode ? ` · ${s.speedMode}` : ''}` : '—'],
      ['Durée totale', duration(planned.totalSec), duration(s.duration)],
      ['Course dans le bloc', duration(planned.reps && planned.runSec ? planned.reps * planned.runSec : null), duration(s.runSec)]
    ]),
    quiet(`Volume du bloc : ${s.blockSource ?? 'inconnu'}. Temps couru : ${s.runSource ?? 'inconnu'}. Distance totale : ${s.totalSource ?? 'inconnue'}.`),
    quiet(`Distance brute Garmin : ${kilometers(stats.finite(s.garminMeters) ? s.garminMeters / 1000 : null)}${s.environment === 'tapis' ? ' (mesure imprécise sur tapis)' : ''}.`)),
    section('Cardio', facts([['FC moyenne estimée (laps pondérés)', bpm(s.heartAverage)], ['FC maximale enregistrée', bpm(s.heartPeak)]]),
      plot('Fréquence cardiaque au fil de la séance', [], [['FC (bpm)', s.heartSeries.map(([sec, y]) => ({ x: sec / 60, y }))]], { series: true }),
      s.speedMode === 'variable' ? quiet('Vitesse variable : la tendance ne mesure pas une dérive à effort constant.') : null),
    section('Boucles et récupération', s.loops.length ? [
      quiet(`${s.loopsConfirmed ? 'Associations de laps confirmées.' : 'Associations provisoires de laps, à confirmer.'} La baisse est la FC du premier point moins celle du dernier point du lap de marche.`),
      repetitionChart('Fréquence cardiaque et récupération par boucle', s),
      table('Boucles de la séance', ['Boucle', 'Laps', 'Course', 'Marche', 'Vitesse réelle', 'Volume', 'FC moyenne course', 'FC moyenne marche', 'Baisse marche'],
        s.loops.map(loop => [loop.index, `${loop.effort.index} / ${loop.recovery?.index ?? '—'}`, duration(loop.effort.sec), duration(loop.recovery?.sec),
          value(loop.actualSpeed, 'km/h'), kilometers(loop.blockKm, loop.blockEstimated), bpm(loop.effort.average),
          bpm(loop.recovery?.average), bpm(loop.recovery?.heartDrop)]))
    ] : unavailable('Aucune association de laps disponible.'),
    s.laps.length ? node('details', {}, node('summary', {}, `Tous les laps Garmin (${s.laps.length})`),
      table('Mesures des laps', ['Lap', 'Durée', 'Garmin', 'FC moyenne', 'FC max', 'Association'],
        s.laps.map(lap => [lap.index, duration(lap.sec), value(lap.meters, 'm'), bpm(lap.average), bpm(lap.peak),
          s.unusedLaps.some(item => item.index === lap.index) ? 'Non associé' : s.loopsConfirmed ? 'Confirmée' : 'Provisoire']))) : null),
    section('Ressenti et récupération déclarés', facts([['Difficulté', s.feeling], ['Score (/10)', value(s.effortScore)],
      ['Aisance respiratoire', s.breathing], ['Fatigue musculaire', s.muscularFatigue], ['J+1', s.j1], ['J+2', s.j2],
      ['Statut de récupération', s.recoveryStatus]]), s.notes ? node('p', { class: 'prose' }, s.notes) : null),
    section('Analyse et décisions', s.analysis ? node('p', { class: 'prose' }, s.analysis) : unavailable('Analyse non renseignée.'),
      s.anomalies.length ? node('ul', { class: 'notice' }, s.anomalies.map(item => node('li', {}, item))) : null,
      s.decision ? facts([['Décision', s.decision.text], ['Justification', s.decision.reason]]) : null,
      s.decisions.length ? node('ul', {}, s.decisions.slice().reverse().map(item => node('li', {}, item.slice(15).trim()))) : null),
    section('Comparer des séances similaires', quiet('Même environnement, vitesse constante identique, mêmes durées de course et de récupération et même nombre de répétitions.'),
      similar.length ? node('div', { class: 'filters' }, select('Séance de comparaison', [['', 'Choisir une séance'],
        ...similar.map(item => [item.id, dateLabel(item.date)])], other?.id ?? '', input => { compareId = input; })) :
        unavailable('Aucune séance comparable selon ces critères.'), comparison))];
}

function calendar() {
  const header = intro('Calendrier', 'Les séances et jours de récupération n’apparaissent que s’ils sont renseignés.');
  if (!fullDashboard() && !data.enabled.sessionSummaries && !data.enabled.plannedDates) {
    return [header, section('Accès restreint', unavailable('Calendrier personnel non publié.'))];
  }
  const changeMonth = delta => {
    const date = new Date(`${month}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + delta);
    month = date.toISOString().slice(0, 7);
    render();
    $(`[data-month="${delta}"]`).focus();
  };
  const first = `${month}-01`;
  const start = stats.monday(first);
  const weeks = [];
  for (let week = start; week.slice(0, 7) <= month; week = stats.shift(week, 7)) {
    const items = data.sessions.filter(s => s.date >= week && s.date <= stats.shift(week, 6));
    const aggregate = stats.totals(items);
    weeks.push(node('div', { class: 'week' }, Array.from({ length: 7 }, (_, index) => {
      const date = stats.shift(week, index);
      const done = items.some(s => s.date === date);
      const planned = data.next?.date === date;
      const rest = data.rest.includes(date);
      return button([date.slice(-2), node('span', { class: 'day-marks', 'aria-hidden': 'true' },
        `${done ? '●' : ''}${planned ? '◆' : ''}${rest ? '▰' : ''}`)], () => {
        selectedDay = date;
        if (date.slice(0, 7) !== month) month = date.slice(0, 7);
        render();
        $(`[data-date="${date}"]`).focus();
      }, {
        class: `day ${date.slice(0, 7) !== month ? 'outside' : ''} ${planned ? 'planned' : ''} ${rest ? 'rest' : ''}`,
        'data-date': date,
        'aria-label': [dateLabel(date, { dateStyle: 'full' }), done && 'Séance réalisée', planned && 'Séance prévue',
          rest && 'Repos planifié'].filter(Boolean).join(' · '),
        'aria-pressed': String(date === selectedDay)
      });
    })));
    if (fullDashboard() || data.enabled.sessionSummaries) {
      weeks.push(node('p', { class: 'weekly' },
        `Semaine du ${dateLabel(week)} · ${aggregate.count} séance(s) · ${coverage('Volume du bloc', aggregate.blockKnown, aggregate.count)} : ${kilometers(aggregate.blockKm, aggregate.blockEstimated)}`));
    }
  }
  const dateSessions = data.sessions.filter(s => s.date === selectedDay);
  const datePlan = selectedDay && selectedDay === data.next?.date;
  const dateRest = data.rest.includes(selectedDay);
  return [header, node('div', { class: 'calendar-layout' }, section(dateLabel(month, { month: 'long', year: 'numeric' }),
    node('div', { class: 'navrow' },
      button('← Précédent', () => changeMonth(-1), { 'data-month': '-1' }),
      button('Suivant →', () => changeMonth(1), { 'data-month': '1' })),
    quiet('● Réalisée · ◆ Prévue · ▰ Récupération planifiée'),
    node('div', { class: 'week' }, ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']
      .map(day => node('span', { class: 'week-label' }, day))), weeks),
    section(selectedDay ? dateLabel(selectedDay, { dateStyle: 'full' }) : 'Détail du jour',
      dateSessions.map(s => node('p', {}, 'Séance réalisée · ', link(s))),
      datePlan ? node('p', {}, node('a', { href: '#accueil' }, 'Voir la prochaine séance')) : null,
      dateRest ? quiet('Récupération explicitement planifiée.') : null,
      !dateSessions.length && !datePlan && !dateRest ? quiet(selectedDay ? 'Aucun événement renseigné ce jour.' : 'Sélectionne un jour du calendrier.') : null))];
}

function method() {
  const final = data.roadmap.at(-1);
  return [intro('Méthodologie', 'L’endurance du Backyard, la répétition sous-maximale du Grease The Groove.'),
    node('div', { class: 'stack' },
      section('Objectif et règles', fullDashboard() ? node('p', { class: 'prose' }, data.methodology) :
        node('p', {}, `Deux tiers de course, un tiers de récupération. Référence : ${value(data.speed, 'km/h')}. Objectif : ${final.loops} cycles de ${final.cycleMin} min. Les paliers sont des cibles ; leur validation est explicite.`)),
      fullDashboard() ? section('Évolutions du programme', node('p', { class: 'prose' }, data.journal)) : null)];
}

const routes = { accueil: home, paliers: roadmap, statistiques: statistics, historique: history, calendrier: calendar, methode: method };
function render(focus = false) {
  const route = location.hash.slice(1).split('/');
  const page = Object.hasOwn(routes, route[0]) || route[0] === 'seance' ? route[0] : 'accueil';
  if (lastRoute !== location.hash) compareId = '';
  lastRoute = location.hash;
  for (const chart of charts.splice(0)) chart.destroy();
  navigation.replaceChildren(...Object.entries(titles).map(([id, title]) =>
    node('a', { href: `#${id}`, 'aria-current': page === id || (page === 'seance' && id === 'historique') ? 'page' : null }, title)));
  main.replaceChildren(...(page === 'seance' ? detail(route[1]) : routes[page]()).filter(Boolean));
  if (focus) main.focus();
}

$('.skip').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});

fetch('./data/dashboard.json').then(response => {
  if (!response.ok) throw new Error('Données indisponibles.');
  return response.json();
}).then(dataset => {
  data = dataset;
  month = (data.sessions[0]?.date ?? data.next?.date ?? todayIso).slice(0, 7);
  $('#mode').textContent = data.mode === 'local' ? 'Carnet local' : 'Version publique';
  render();
  window.addEventListener('hashchange', () => render(true));
}).catch(error => {
  main.replaceChildren(node('h1', {}, 'Carnet indisponible'),
    node('p', { role: 'alert' }, `${error.message} Génère le tableau de bord puis ouvre-le depuis le serveur de prévisualisation.`));
});
