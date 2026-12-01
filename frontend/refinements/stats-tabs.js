/* Compiled into the recovered statistics module, using its React imports. */
function FiscusBreakdown({ children, variants, sources, total }) {
  const [mode, setMode] = l.useState('expenses');
  const id = l.useId();
  const tabs = [
    { key: 'expenses', label: '分类消费占比' },
    { key: 'income', label: '收入' },
  ];
  function onKeyDown(event, index) {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1
      : ['ArrowLeft', 'ArrowRight'].includes(event.key) ? 1 - index : null;
    if (next === null) return;
    event.preventDefault();
    setMode(tabs[next].key);
    document.getElementById(`${id}-${tabs[next].key}-tab`)?.focus();
  }
  return e.jsxs($.div, {
    variants,
    className: 'fiscus-breakdown bg-card border rounded-xl p-4',
    children: [
      e.jsx('div', {
        role: 'tablist', 'aria-label': '收支分析', className: 'fiscus-breakdown-tabs',
        children: tabs.map((tab, index) => e.jsx('button', {
          type: 'button', role: 'tab', id: `${id}-${tab.key}-tab`,
          'aria-controls': `${id}-${tab.key}-panel`, 'aria-selected': mode === tab.key,
          tabIndex: mode === tab.key ? 0 : -1,
          onClick: () => setMode(tab.key), onKeyDown: event => onKeyDown(event, index),
          children: tab.label,
        }, tab.key)),
      }),
      e.jsx('div', {
        role: 'tabpanel', id: `${id}-expenses-panel`, 'aria-labelledby': `${id}-expenses-tab`,
        hidden: mode !== 'expenses', tabIndex: 0, className: 'fiscus-expense-content', children,
      }),
      e.jsx('div', {
        role: 'tabpanel', id: `${id}-income-panel`, 'aria-labelledby': `${id}-income-tab`,
        hidden: mode !== 'income', tabIndex: 0, className: 'fiscus-income-content',
        children: e.jsx(is, { sources, total }),
      }),
    ],
  });
}

function FiscusSubscriptionForm({scopeId, onCreated}) {
  const t = value => window.FiscusUI.translate(value);
  const [step, setStep] = l.useState('closed');
  const [name, setName] = l.useState('');
  const [amount, setAmount] = l.useState('');
  const [day, setDay] = l.useState('');
  const [error, setError] = l.useState(false);
  const saving = l.useRef(false);
  const alive = l.useRef(true);
  l.useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const value = Number(amount);
  const valid = name.trim() && amount.trim() && Number.isFinite(value) && value > 0 &&
    Number.isSafeInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < 0.00001 &&
    Number.isInteger(Number(day)) && Number(day) >= 1 && Number(day) <= 31;
  const now = new Date(Date.now() + 8 * 3600000);
  const dueDate = (month) => {
    const year = now.getUTCFullYear();
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return new Date(Date.UTC(year, month, Math.min(last, Number(day))));
  };
  const first = valid ? (dueDate(now.getUTCMonth()).toISOString().slice(0,10) >= now.toISOString().slice(0,10)
    ? dueDate(now.getUTCMonth()) : dueDate(now.getUTCMonth() + 1)).toISOString().slice(0,10) : '';
  const reset = () => {
    setName('');
    setAmount('');
    setDay('');
    setError(false);
    setStep('closed');
  };
  async function submit(event) {
    event.preventDefault();
    if (!valid || saving.current) return;
    if (step === 'edit') {
      setStep('review');
      return;
    }
    saving.current = true;
    setError(false);
    setStep('saving');
    try {
      const result = await R.createSubscription({
        scopeId, name: name.trim(), amount: value, dayOfMonth: Number(day), category: 'Other',
      });
      if (!result?.success || !result.item) throw new Error('Subscription not saved');
      if (alive.current) {
        onCreated(result.item);
        reset();
      }
    } catch {
      if (alive.current) {
        setError(true);
        setStep('review');
      }
    } finally {
      saving.current = false;
    }
  }
  if (step === 'closed') return e.jsx('button', {
    type: 'button', className: 'fiscus-sub-primary', onClick: () => setStep('edit'),
    children: t('新增订阅'),
  });
  const editing = step === 'edit';
  return e.jsxs('form', { className: 'fiscus-sub-form', onSubmit: submit, children: [
    editing ? e.jsxs('div', { className: 'fiscus-sub-fields', children: [
      e.jsxs('label', { children: [t('订阅名称'), e.jsx('input', {
        required: true, maxLength: 100, value: name,
        placeholder: t('订阅名称（如房租）'), onChange: event => setName(event.target.value),
      })] }),
      e.jsxs('label', { children: [t('金额（元）'), e.jsx('input', {
        type: 'number', inputMode: 'decimal', min: '0.01', step: '0.01',
        required: true, value: amount, onChange: event => setAmount(event.target.value),
      })] }),
      e.jsxs('label', { children: [t('每月扣费日'), e.jsxs('select', {
        'aria-label': t('每月扣费日'), required: true, value: day, onChange: event => setDay(event.target.value),
        children: [e.jsx('option', {value: '', disabled: true, children: t('请选择日期')}),
          ...Array.from({length:31}, (_, index) => e.jsx('option', {value: index + 1, children: index + 1}, index + 1))],
      })] }),
      e.jsx('p', {children: t('遇到短月份，在当月最后一天入账。')}),
    ] }) : e.jsxs('div', { className: 'fiscus-sub-review', children: [
      e.jsx('p', { 'data-fiscus-user-content': 'field', children: name.trim() }),
      e.jsx('p', {children: '¥' + value.toFixed(2) + ' · ' + t('每月扣费日') + ' ' + day}),
      e.jsx('p', {children: t('首次入账日') + ' ' + first}),
    ] }),
    error && e.jsx('p', { role: 'alert', className: 'fiscus-entry-form-error', children: t('订阅保存失败，请重试。') }),
    e.jsxs('div', { className: 'fiscus-sub-actions', children: [
      e.jsx('button', {type: 'button', disabled: step === 'saving', onClick: editing ? reset : () => {setError(false);setStep('edit');},
        children: t(editing ? '取消' : '返回修改')}),
      e.jsx('button', {type: 'submit', className: 'fiscus-sub-primary', disabled: !valid || step === 'saving',
        children: t(step === 'saving' ? '正在保存' : editing ? '检查订阅' : '确认添加订阅')}),
    ] }),
  ] });
}

function FiscusCategoryOverlay({ onClick: close, children }) {
  const ref = l.useRef(null);
  l.useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return e.jsx('dialog', {
    ref,
    className: 'fiscus-category-overlay',
    'aria-labelledby': 'fiscus-category-title',
    onClick: close,
    onCancel: event => {
      event.preventDefault();
      close();
    },
    children,
  });
}

function FiscusCategoryProjects({ expenses, memberFor }) {
  const t = window.FiscusUI.translate;
  const groups = new Map();
  for (const expense of expenses) {
    const title = expense.merchant?.trim() || expense.description?.trim() || '';
    const key = title ? 'name:' + title.normalize('NFC').replace(/\s+/g, ' ').toLowerCase() : 'entry:' + expense.id;
    if (!groups.has(key)) groups.set(key, { title, entries: [], cents: 0 });
    const group = groups.get(key);
    group.entries.push(expense);
    group.cents += Math.round(expense.amount * 100);
  }
  const renderEntry = expense => e.jsx(Mt, { expense, member: memberFor(expense) }, expense.id);
  return [...groups].map(([key, { title, entries, cents }]) => {
    if (entries.length === 1) return renderEntry(entries[0]);
    const people = new Map();
    for (const entry of entries) {
      const identity = entry.byId || entry.by;
      if (!identity) continue;
      const key = identity.trim().toLowerCase();
      if (!people.has(key)) people.set(key, memberFor(entry) || { name: entry.by || identity, emoji: '🙂' });
    }
    const count = t('共 {n} 笔').replace('{n}', String(entries.length));
    return e.jsxs('details', { className: 'fiscus-category-project', children: [
      e.jsxs('summary', { className: 'fiscus-entry-row', children: [
        e.jsxs('div', { className: 'fiscus-entry-details', children: [
          e.jsx(Mt, { expense: entries[0], iconOnly: true, projectMembers: [...people.values()] }),
          e.jsxs('div', { children: [
            e.jsx('p', { className: 'fiscus-category-project-title', 'data-fiscus-user-content': 'field', children: title }),
            e.jsx('p', { className: 'fiscus-category-project-count', children: count }),
          ] }),
        ] }),
        e.jsx('span', { className: 'fiscus-entry-amount fiscus-category-project-total', children: '¥' + (cents / 100).toFixed(2) }),
        e.jsx('span', { className: 'fiscus-category-project-chevron', 'aria-hidden': true, children: '›' }),
      ] }),
      e.jsx('div', { className: 'fiscus-category-project-entries', children: entries.map(renderEntry) }),
    ] }, key);
  });
}

function useHistoricalMonth(scope, month, member, enabled, expenses) {
  const [snapshots, setSnapshots] = l.useState(() => new Map());
  const account = Ce();
  const key = JSON.stringify([account?.username, scope, month, member]);
  const pending = !!(account && R.hasPendingLedger?.(scope, account.username));
  const stored = snapshots.get(key);
  const snapshot = enabled && !pending && stored?.expenses === expenses ? stored.result : null;
  l.useEffect(() => {
    if (!enabled || !scope || !account || navigator.onLine === false || pending || snapshot) return;
    let active = true;
    R.getMonthlyStats(scope, month, member).then(result => {
      if (active && result.success && Number.isFinite(result.expense) && result.byCategory) {
        setSnapshots(previous => {
          const next = new Map(previous);
          if (!next.has(key) && next.size >= 12) next.delete(next.keys().next().value);
          next.set(key, { expenses, result });
          return next;
        });
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [scope, month, member, enabled, expenses, key, pending, snapshot]);
  return snapshot;
}

function useMonthlyCategory(scope, month, member, category, localExpenses, enabled) {
  const [page, setPage] = l.useState(null);
  l.useEffect(() => {
    if (!enabled || !scope || !category) return;
    let active = true;
    R.getExpenses(scope, { month, member, category }).then(result => {
      if (active && result.success && Array.isArray(result.expenses)) {
        setPage({ scope, month, member, category, localExpenses, expenses: result.expenses });
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [scope, month, member, category, localExpenses, enabled]);
  return enabled && page?.scope === scope && page.month === month && page.member === member &&
    page.category === category && page.localExpenses === localExpenses ? page.expenses : localExpenses;
}
