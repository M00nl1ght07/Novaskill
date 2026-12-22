/* NovaSkill: логика переключателей и расчёта штата.
   Данные лежат здесь же константами, сеть не используется.
   В разметку пишем только через textContent и свойства DOM, без innerHTML. */
(() => {
  'use strict';

  // ---------- Данные из отчёта ----------

  const PERIODS = Object.freeze({
    jun: { warm: 92, hot: 9 },
    jul: { warm: 127, hot: 14 },
    aug: { warm: 176, hot: 18 },
  });

  const FUNNELS = Object.freeze({
    warm: {
      steps: [100, 64, 18, 7],
      note: 'Из 100 тёплых контактов до полной оплаты доходят 7. Треть теряется ещё до диалога.',
    },
    hot: {
      steps: [100, 82, 61, 43],
      note: 'Из 100 горячих заявок оплачивают 43. Каждая такая заявка, оставленная до утра, стоит дороже всего.',
    },
  });

  // Число контактов в день для каждого сценария калькулятора
  const SCENARIOS = Object.freeze({
    usual: { warm: 176, note: 'Обычный день августа: 176 контактов, около 48 ч полезной работы.' },
    launch: { warm: 420, note: 'День запуска: 420 контактов, около 115 ч полезной работы. Оценка пропорционально потоку.' },
  });

  // Допущения из задания: 48 ч полезной работы в день дают 176 контактов августа,
  // менеджер закрывает 7 полезных часов за смену. Остальные периоды считаем пропорцией.
  const HOURS_AUG = 48;
  const WARM_AUG = 176;
  const SHIFT_HOURS = 7;
  const DAYS_OPEN = 7;      // отдел работает без выходных
  const DAYS_WORKED = 5;    // график 5/2
  const RESERVE = 1.2;      // запас на отпуска, болезни и пики
  const SHIFT_MIN = 4;
  const SHIFT_MAX = 20;
  const CHART_HOURS = 11.2; // высота столбца менеджера в часах: 7 ч смены занимают 62,5%

  const DEFAULTS = Object.freeze({ period: 'aug', funnel: 'warm', scenario: 'usual', shift: 7 });
  const state = { ...DEFAULTS };

  // ---------- Мелкие помощники ----------

  const $ = (id) => document.getElementById(id);
  const oneDecimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmt = (x) => oneDecimal.format(x);
  const hoursFor = (warm) => HOURS_AUG * warm / WARM_AUG;
  const clampShift = (n) => Math.min(SHIFT_MAX, Math.max(SHIFT_MIN, n));
  const setText = (el, value) => { if (el) el.textContent = String(value); };

  function setPressed(attr, value) {
    document.querySelectorAll(`button[${attr}]`).forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.getAttribute(attr) === value));
    });
  }

  // ---------- Состояние в адресе страницы ----------
  // Сценарий можно переслать ссылкой. Из адреса берём только значения из белого списка:
  // всё остальное молча отбрасывается и в страницу не попадает.

  function readUrl() {
    let params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch {
      return;
    }
    const pick = (key, allowed) => {
      const value = params.get(key);
      if (value !== null && Object.hasOwn(allowed, value)) state[key] = value;
    };
    pick('period', PERIODS);
    pick('funnel', FUNNELS);
    pick('scenario', SCENARIOS);

    const shift = params.get('shift');
    if (shift !== null && /^\d{1,2}$/.test(shift)) state.shift = clampShift(Number(shift));
  }

  function writeUrl() {
    const params = new URLSearchParams();
    for (const key of Object.keys(DEFAULTS)) {
      if (state[key] !== DEFAULTS[key]) params.set(key, String(state[key]));
    }
    const query = params.toString();
    const url = window.location.pathname + (query ? `?${query}` : '') + window.location.hash;
    try {
      window.history.replaceState(null, '', url);
    } catch {
      // При открытии файла с диска браузер может запретить менять адрес. Страница работает и без этого.
    }
  }

  // ---------- Полосы «из ста» ----------

  function buildStrips() {
    document.querySelectorAll('.strip').forEach((strip) => {
      const cells = document.createDocumentFragment();
      for (let i = 0; i < 100; i += 1) cells.appendChild(document.createElement('i'));
      strip.appendChild(cells);
      fillStrip(strip, Number(strip.dataset.n) || 0);
    });
  }

  function fillStrip(strip, count) {
    const cells = strip.children;
    for (let i = 0; i < cells.length; i += 1) cells[i].classList.toggle('is-on', i < count);
  }

  // ---------- Блок «Поток» ----------

  function renderPeriod() {
    const { warm, hot } = PERIODS[state.period];
    const isJune = state.period === 'jun';
    const isAugust = state.period === 'aug';

    setPressed('data-period', state.period);
    setText($('kpi-warm'), warm);
    setText($('kpi-hot'), hot);
    setText($('kpi-ratio'), fmt(warm / hot));
    setText($('kpi-growth'), isJune ? 'точка отсчёта' : `+${Math.round((warm / PERIODS.jun.warm - 1) * 100)}% к июню`);
    setText($('kpi-need'), Math.ceil(hoursFor(warm) / SHIFT_HOURS));
    setText($('kpi-need-note'), isAugust ? '48 ч работы в день / 7 ч' : 'оценка пропорционально потоку');

    document.querySelectorAll('[data-col]').forEach((col) => {
      col.classList.toggle('is-current', col.dataset.col === state.period);
    });
  }

  // ---------- Блок «Воронка» ----------

  function renderFunnel() {
    const { steps, note } = FUNNELS[state.funnel];
    setPressed('data-funnel', state.funnel);
    steps.forEach((value, i) => {
      setText(document.querySelector(`[data-step="${i}"]`), value);
      const strip = document.querySelector(`[data-step-strip="${i}"]`);
      if (strip) fillStrip(strip, value);
    });
    setText($('funnel-note'), note);
  }

  // ---------- Блок «Расчёт штата» ----------

  function buildPeople() {
    const box = $('people');
    if (!box) return;
    for (let i = 0; i < SHIFT_MAX; i += 1) {
      const person = document.createElement('i');
      person.appendChild(document.createElement('b')); // контур смены в 7 часов
      box.appendChild(person);
    }
  }

  function statusFor(need, capacity) {
    const util = need / capacity;
    if (util > 1) {
      return { id: 'deficit', name: 'Дефицит', text: `Не хватает ${fmt(need - capacity)} ч в день. Часть контактов останется без ответа.` };
    }
    if (util >= 0.85) {
      return { id: 'balance', name: 'Баланс', text: `Смена закрывает поток почти без запаса: свободно ${fmt(capacity - need)} ч в день.` };
    }
    return { id: 'reserve', name: 'Резерв', text: `Свободно ${fmt(capacity - need)} ч в день. Это запас на пики или лишние расходы.` };
  }

  function renderStaff() {
    const scenario = SCENARIOS[state.scenario];
    const n = state.shift;
    const need = hoursFor(scenario.warm);
    const capacity = n * SHIFT_HOURS;
    const perPerson = need / n;
    const status = statusFor(need, capacity);
    const staffBase = Math.ceil(n * DAYS_OPEN / DAYS_WORKED);

    setPressed('data-scenario', state.scenario);
    setText($('scenario-note'), scenario.note);

    const range = $('shift');
    if (range) {
      range.value = String(n);
      range.setAttribute('aria-valuetext', `${n} в смене, ${status.name.toLowerCase()}`);
    }
    setText($('shift-value'), n);
    const dec = $('shift-dec');
    const inc = $('shift-inc');
    if (dec) dec.disabled = n <= SHIFT_MIN;
    if (inc) inc.disabled = n >= SHIFT_MAX;

    const result = $('calc-result');
    if (result) result.dataset.status = status.id;
    setText($('status-name'), status.name);
    setText($('status-text'), status.text);
    setText($('stat-load'), fmt(perPerson));
    setText($('stat-util'), Math.round(need / capacity * 100));
    setText($('stat-base'), staffBase);
    setText($('stat-reserve'), Math.ceil(staffBase * RESERVE));

    const people = $('people');
    if (people) {
      const inShift = Math.min(perPerson, SHIFT_HOURS);
      const overflow = Math.min(Math.max(perPerson - SHIFT_HOURS, 0), CHART_HOURS - SHIFT_HOURS);
      people.style.setProperty('--base', `${inShift / CHART_HOURS * 100}%`);
      people.style.setProperty('--over', `${overflow / CHART_HOURS * 100}%`);
      Array.from(people.children).forEach((person, i) => { person.hidden = i >= n; });
    }
  }

  // ---------- Окно с рекомендацией ----------

  function initDialog() {
    const dialog = $('rec');
    if (!dialog) return;
    const root = document.documentElement;

    const open = () => {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
        root.classList.add('is-locked');
      } else {
        // Очень старый браузер без <dialog>: показываем блок прямо в потоке страницы
        dialog.setAttribute('open', '');
        dialog.scrollIntoView();
      }
    };
    const close = () => {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    };

    document.querySelectorAll('[data-open-rec]').forEach((btn) => btn.addEventListener('click', open));
    document.querySelectorAll('[data-close-rec]').forEach((btn) => btn.addEventListener('click', close));
    dialog.addEventListener('close', () => root.classList.remove('is-locked'));
    // Клик по затемнению приходит на сам <dialog>, клик по содержимому на его детей
    dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  }

  // ---------- Запуск ----------

  function update(patch) {
    Object.assign(state, patch);
    if ('period' in patch) renderPeriod();
    if ('funnel' in patch) renderFunnel();
    if ('scenario' in patch || 'shift' in patch) renderStaff();
    writeUrl();
  }

  function bind() {
    document.querySelectorAll('button[data-period]').forEach((btn) => {
      btn.addEventListener('click', () => update({ period: btn.dataset.period }));
    });
    document.querySelectorAll('button[data-funnel]').forEach((btn) => {
      btn.addEventListener('click', () => update({ funnel: btn.dataset.funnel }));
    });
    document.querySelectorAll('button[data-scenario]').forEach((btn) => {
      btn.addEventListener('click', () => update({ scenario: btn.dataset.scenario }));
    });

    const range = $('shift');
    if (range) range.addEventListener('input', () => update({ shift: clampShift(Number(range.value) || DEFAULTS.shift) }));
    const dec = $('shift-dec');
    const inc = $('shift-inc');
    if (dec) dec.addEventListener('click', () => update({ shift: clampShift(state.shift - 1) }));
    if (inc) inc.addEventListener('click', () => update({ shift: clampShift(state.shift + 1) }));
  }

  readUrl();
  buildStrips();
  buildPeople();
  renderPeriod();
  renderFunnel();
  renderStaff();
  bind();
  initDialog();
})();
