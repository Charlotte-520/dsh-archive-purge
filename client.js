/**
 * Client half of dsh-archive-purge: the sidebar entry, the management
 * page, and the confirmation dialog. Data flows through the Host fetch
 * routes registered in index.js (authenticated same-origin POSTs, the same
 * pattern the session-log export uses). The confirm dialog is mounted in the
 * root `shell.overlay` seat — the host convention for app-level modals — and
 * keeps Modal behavior users rely on: initial focus on Cancel, Tab trapped
 * inside, Escape and backdrop dismiss (except while running), focus restored
 * on close. Large selections require typing DELETE.
 */
window.__ModuleLoader__.load({
  id: 'dsh-archive-purge',
  factory(require) {
    const React = require('react');
    const { useState, useEffect, useCallback, useRef, useSyncExternalStore, useId } = React;
    const h = React.createElement;

    const NS = 'archivePurge';
    const PANEL_ID = 'archive-purge';
    const LIST_URL = 'api/archive-purge/list';
    const PURGE_URL = 'api/archive-purge/purge';
    /** Selections at or above this many sessions (parents + sub-sessions) must be typed-confirmed. */
    const TOKEN_THRESHOLD = 10;
    /** ids per HTTP request; the Host caps at 200. */
    const CHUNK = 100;

    const DICT = {
      zh: {
        panel: '归档清理',
        title: '归档清理',
        intro: '选择已归档的对话，彻底删除其完整会话日志与投影缓存记录，并解除归档标记；删除后条目立即从侧栏消失。子会话随父对话一并删除。此操作不可恢复。',
        notDeleted: '不会删除：共享附件库、工作目录中已生成的文件、由该对话 fork 出的其他对话（它们各自保留副本）、以及系统临时目录中的工具溢出文件（会自动清理）。',
        refresh: '刷新',
        selectAll: '全选可删除项',
        clear: '清除选择',
        deleteSelected: '彻底删除',
        loading: '正在读取归档列表…',
        empty: '没有已归档的对话。',
        errLoad: '加载归档列表失败，请重试。',
        errPurge: '删除请求失败。',
        sizeLabel: '日志',
        childrenLabel: '个子会话',
        chipActive: '仍在使用',
        chipGone: '仅归档记录',
        chipInvalid: '标识不合法',
        untitled: '未命名对话',
        rowSelect: '选择该对话',
        confirmTitle: '确认彻底删除',
        confirmCount: '将删除 {n} 个已归档对话（含 {m} 个子会话）的完整会话日志与缓存记录，并解除归档。',
        confirmTail: '此操作不可恢复。共享附件与工作目录中的文件不受影响。',
        childPrefix: '子会话',
        tokenLabel: '输入 DELETE 以确认本次批量删除',
        cancel: '取消',
        confirmOk: '确认不可恢复删除',
        doneDeleted: '已彻底删除 {n} 个已归档对话（含 {m} 个子会话）',
        doneBytes: '，约可释放 {size}',
        doneSkipped: '，跳过 {k} 个：',
        reasonOpen: '会话仍在使用，请先关闭它',
        reasonNotArchived: '不在归档列表中',
        reasonBadId: '标识不合法',
        reasonFailed: '删除失败；若其日志已消失，再删一次即可清除归档记录',
      },
      en: {
        panel: 'Purge archived',
        title: 'Purge archived conversations',
        intro: 'Select archived conversations to permanently delete their full session logs and projection-cache records and to clear the archive entry; deleted rows disappear from the sidebar immediately. Sub-sessions are deleted with their parent. This cannot be undone.',
        notDeleted: 'Not deleted: the shared attachment store, files already written to working directories, conversations forked from these sessions (each keeps its own copy), and tool-spill files in the system temp directory (self-sweeping).',
        refresh: 'Refresh',
        selectAll: 'Select all deletable',
        clear: 'Clear selection',
        deleteSelected: 'Purge',
        loading: 'Loading archived sessions…',
        empty: 'No archived conversations.',
        errLoad: 'Failed to load the archive list. Try again.',
        errPurge: 'The purge request failed.',
        sizeLabel: 'log',
        childrenLabel: 'sub-sessions',
        chipActive: 'still open',
        chipGone: 'archive entry only',
        chipInvalid: 'invalid id',
        untitled: 'Untitled conversation',
        rowSelect: 'Select this conversation',
        confirmTitle: 'Confirm permanent delete',
        confirmCount: 'This permanently deletes the full session logs and cache records of {n} archived conversations (plus {m} sub-sessions) and clears their archive entries.',
        confirmTail: 'This cannot be undone. Shared attachments and files in your working directories are untouched.',
        childPrefix: 'sub-session',
        tokenLabel: 'Type DELETE to confirm this bulk delete',
        cancel: 'Cancel',
        confirmOk: 'Delete permanently',
        doneDeleted: 'Permanently deleted {n} archived conversation(s) (with {m} sub-session(s))',
        doneBytes: ', ~{size} reclaimed',
        doneSkipped: ', skipped {k}: ',
        reasonOpen: 'The conversation is still open; close it first',
        reasonNotArchived: 'Not in the archive list',
        reasonBadId: 'Invalid session id',
        reasonFailed: 'Deletion failed; if its log is already gone, purge again to clear the archive entry',
      },
    };

    const REASON_KEYS = {
      'open': 'reasonOpen',
      'not-archived': 'reasonNotArchived',
      'bad-id': 'reasonBadId',
      'failed': 'reasonFailed',
    };

    function format(t, template, values) {
      return template.replace(/\{(\w+)\}/g, (all, key) => (values[key] !== undefined ? String(values[key]) : all));
    }

    function formatSize(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    function formatDate(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '';
      try {
        return new Date(value).toLocaleDateString();
      } catch {
        return '';
      }
    }

    const styles = {
      page: { height: '100%', overflow: 'auto', padding: '24px 28px', background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)' },
      inner: { maxWidth: 760, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 },
      title: { fontSize: 20, fontWeight: 600, margin: 0 },
      intro: { fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', margin: 0 },
      note: { fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-label-tertiary)', margin: 0 },
      toolbar: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
      list: { display: 'flex', flexDirection: 'column', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 10, overflow: 'hidden' },
      row: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderTop: '1px solid var(--dsw-alias-border-l3)', cursor: 'pointer' },
      firstRow: { borderTop: 'none' },
      rowTitle: { fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '0 1 auto', maxWidth: '55%' },
      rowMeta: { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 },
      chip: { fontSize: 11, padding: '2px 8px', borderRadius: 999, border: '1px solid var(--dsw-alias-border-l3)', color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' },
      chipDanger: { color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' },
      button: { fontSize: 13, padding: '6px 14px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l3)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer' },
      buttonDanger: { background: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)', color: 'var(--dsw-alias-label-on-color)' },
      buttonDisabled: { opacity: 0.5, cursor: 'default' },
      notice: { fontSize: 13, lineHeight: 1.6, padding: '10px 12px', borderRadius: 8, background: 'var(--dsw-alias-interactive-bg-active)', color: 'var(--dsw-alias-label-primary)' },
      noticeError: { color: 'var(--dsw-alias-state-error-primary)' },
      mask: { position: 'fixed', inset: 'var(--dsh-frame-chrome-top, 0px) 0 0 0', background: 'var(--dsw-alias-bg-mask-3)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 },
      dialog: { width: 'min(480px, 100%)', background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l3)', borderRadius: 12, padding: 20, display: 'flex', flexDirection: 'column', gap: 14, color: 'var(--dsw-alias-label-primary)', outline: 'none' },
      dialogTitle: { fontSize: 16, fontWeight: 600, margin: 0 },
      dialogBody: { fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)', margin: 0 },
      dialogList: { fontSize: 12, lineHeight: 1.7, maxHeight: 180, overflow: 'auto', margin: 0, paddingLeft: 18 },
      dialogActions: { display: 'flex', justifyContent: 'flex-end', gap: 10 },
      tokenInput: { fontSize: 13, padding: '6px 10px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l3)', background: 'transparent', color: 'var(--dsw-alias-label-primary)' },
      checkbox: { width: 16, height: 16, margin: 0, flex: '0 0 auto', accentColor: 'var(--dsw-alias-state-business-primary)' },
    };

    function PanelIcon({ size }) {
      const cut = useId().replace(/[^a-zA-Z0-9_-]/g, '') || 'ap';
      const s = size ?? 16;
      return h('svg', {
        viewBox: '0 0 36 36', width: s, height: s, 'aria-hidden': true,
        style: { display: 'block', flex: '0 0 auto' },
      },
        h('mask', { id: `apc-${cut}` },
          h('rect', { x: 0, y: 0, width: 36, height: 36, fill: '#fff' }),
          h('circle', { cx: 27, cy: 11, r: 6, fill: '#000' })),
        h('g', { mask: `url(#apc-${cut})` },
          h('rect', { x: 6, y: 8, width: 24, height: 6, rx: 1.5, fill: 'currentColor' }),
          h('path', { d: 'M8.5 16.5H27.5V27a2 2 0 0 1-2 2H10.5a2 2 0 0 1-2-2Z', fill: 'currentColor', opacity: 0.62 }),
          h('rect', { x: 15, y: 19.5, width: 6, height: 1.8, rx: 0.9, fill: 'currentColor' })),
        h('g', { stroke: '#c95d5d', strokeWidth: 2.4, strokeLinecap: 'round' },
          h('line', { x1: 24.8, y1: 8.8, x2: 29.2, y2: 13.2 }),
          h('line', { x1: 29.2, y1: 8.8, x2: 24.8, y2: 13.2 })));
    }

    /**
     * The confirmation dialog, rendered inside the root overlay.
     * Focus starts on Cancel — never on the destructive button.
     */
    function ConfirmDialog({ rows, busy, onCancel, onConfirm, t }) {
      const panelRef = useRef(null);
      const cancelRef = useRef(null);
      const restoreRef = useRef(null);
      const [token, setToken] = useState('');
      const childCount = rows.reduce((sum, row) => sum + (row.children || 0), 0);
      const total = rows.length + childCount;
      const needsToken = total >= TOKEN_THRESHOLD;
      const tokenOk = !needsToken || token.trim().toUpperCase() === 'DELETE';
      useEffect(() => {
        restoreRef.current = document.activeElement;
        if (cancelRef.current) cancelRef.current.focus();
        return () => {
          const previous = restoreRef.current;
          if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
        };
      }, []);
      const onKeyDown = (event) => {
        if (busy) return;
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
          return;
        }
        if (event.key !== 'Tab' || panelRef.current === null) return;
        const focusables = panelRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex="-1"]');
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      };
      return h('div', {
        style: styles.mask,
        onMouseDown: (event) => { if (!busy && event.target === event.currentTarget) onCancel(); },
      },
        h('div', {
          ref: panelRef, role: 'dialog', 'aria-modal': true, tabIndex: -1,
          'aria-labelledby': 'archive-purge-confirm-title', style: styles.dialog, onKeyDown,
        },
          h('h2', { id: 'archive-purge-confirm-title', style: styles.dialogTitle }, t('confirmTitle')),
          h('p', { style: styles.dialogBody }, format(t, t('confirmCount'), { n: rows.length, m: childCount })),
          h('p', { style: styles.dialogBody }, t('confirmTail')),
          h('ul', { style: styles.dialogList }, rows.map((row) => [
            h('li', { key: row.sessionId }, row.title || t('untitled')),
            ...(row.children > 0
              ? [h('li', { key: `${row.sessionId}-children`, style: { listStyle: 'none', marginLeft: -14, color: 'var(--dsw-alias-label-tertiary)' }, },
                  `${t('childPrefix')}: ${(row.childTitles || []).join(' / ') || row.children}`)]
              : []),
          ])),
          needsToken && h('label', { style: { ...styles.dialogBody, display: 'flex', flexDirection: 'column', gap: 6 } },
            t('tokenLabel'),
            h('input', {
              style: styles.tokenInput, value: token, disabled: busy, autoComplete: 'off', spellCheck: false,
              onChange: (event) => setToken(event.target.value),
            })),
          h('div', { style: styles.dialogActions },
            h('button', { ref: cancelRef, type: 'button', style: styles.button, onClick: onCancel, disabled: busy }, t('cancel')),
            h('button', {
              type: 'button',
              style: { ...styles.button, ...styles.buttonDanger, ...(!tokenOk || busy ? styles.buttonDisabled : {}) },
              onClick: onConfirm, disabled: !tokenOk || busy,
            }, busy ? '…' : t('confirmOk')))));
    }

    /** The root-overlay mount of the dialog; shows what the page store holds. */
    function OverlayDialog({ t, store }) {
      const state = useSyncExternalStore(store.subscribe, store.get);
      if (state === null) return null;
      return h(ConfirmDialog, { ...state, t });
    }

    async function postJson(url, body) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      return { ok: response.ok, status: response.status, data };
    }

    function PurgePage({ t, store, refreshList }) {
      const [rows, setRows] = useState(null);
      const [loadError, setLoadError] = useState(false);
      const [selected, setSelected] = useState(() => new Set());
      const [busy, setBusy] = useState(false);
      const [summary, setSummary] = useState(null);

      const load = useCallback(async () => {
        setLoadError(false);
        const { ok, data } = await postJson(LIST_URL);
        if (!ok || data === null || !Array.isArray(data.rows)) {
          setRows(null);
          setLoadError(true);
          return;
        }
        setRows(data.rows);
        setSelected((prev) => new Set(data.rows.filter((row) => prev.has(row.sessionId) && !row.active && !row.badId).map((row) => row.sessionId)));
      }, []);

      useEffect(() => { void load(); }, [load]);

      const toggle = (id) => {
        if (busy) return;
        setSelected((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id); else next.add(id);
          return next;
        });
      };

      const deletable = (rows ?? []).filter((row) => !row.active && !row.badId);
      const chosen = deletable.filter((row) => selected.has(row.sessionId));

      const runPurge = useCallback(async (targets) => {
        setBusy(true);
        store.set({ rows: targets, busy: true, onCancel: () => store.set(null), onConfirm: () => {} });
        const ids = targets.map((row) => row.sessionId);
        const results = [];
        let requestError = null;
        try {
          for (let start = 0; start < ids.length; start += CHUNK) {
            const { ok, data } = await postJson(PURGE_URL, { sessionIds: ids.slice(start, start + CHUNK), confirm: true });
            if (!ok || data === null || !Array.isArray(data.results)) {
              requestError = (data && data.error) || 'purge-request-failed';
              console.error('archive-purge:', requestError);
              ids.slice(start, start + CHUNK).forEach((id) => results.push({ id, status: 'failed', reason: 'failed' }));
              continue;
            }
            results.push(...data.results);
          }
        } finally {
          store.set(null);
          setBusy(false);
        }
        const deleted = results.filter((item) => item.status === 'deleted');
        const skipped = results.filter((item) => item.status !== 'deleted');
        const titles = new Map((rows ?? []).map((row) => [row.sessionId, row]));
        const childSum = deleted.reduce((sum, item) => sum + Math.max((item.members || 1) - 1, 0), 0);
        const reclaimed = deleted.reduce((sum, item) => sum + (titles.get(item.id)?.sizeBytes || 0), 0);
        if (deleted.length > 0 || skipped.length > 0) {
          setSummary({
            error: requestError !== null && deleted.length === 0 && skipped.length === 0 ? t('errPurge') : null,
            groups: deleted.length,
            childSum,
            reclaimed,
            skipped: skipped.map((item) => ({ title: titles.get(item.id)?.title || item.id.replace(/^session-/, '').slice(0, 8), reason: REASON_KEYS[item.reason] || 'reasonFailed' })),
          });
        } else {
          setSummary({ error: t('errPurge'), groups: 0, childSum: 0, reclaimed: 0, skipped: [] });
        }
        const deletedIds = new Set(deleted.map((item) => item.id));
        setSelected((prev) => new Set([...prev].filter((id) => !deletedIds.has(id))));
        void load();
        // Make the sidebar re-pull the Host session list: rows whose files are gone
        // (and were never live in this Host run) disappear at once.
        refreshList();
      }, [load, refreshList, rows, store, t]);

      const openConfirm = () => {
        if (chosen.length === 0) return;
        store.set({ rows: chosen, busy: false, onCancel: () => store.set(null), onConfirm: () => void runPurge(chosen) });
      };

      const body = [];
      body.push(h('h1', { style: styles.title }, t('title')));
      body.push(h('p', { style: styles.intro }, t('intro')));
      body.push(h('p', { style: styles.note }, t('notDeleted')));
      if (summary !== null) {
        const text = summary.error ?? (
          format(t, t('doneDeleted'), { n: summary.groups, m: summary.childSum })
          + (summary.reclaimed > 0 ? format(t, t('doneBytes'), { size: formatSize(summary.reclaimed) }) : '')
          + (summary.skipped.length > 0
              ? format(t, t('doneSkipped'), { k: summary.skipped.length })
                + summary.skipped.map((item) => `${item.title}: ${t(item.reason)}`).join('; ')
              : ''));
        body.push(h('div', { role: 'status', 'aria-live': 'polite', style: { ...styles.notice, ...(summary.error ? styles.noticeError : {}) } }, text));
      }
      body.push(h('div', { style: styles.toolbar },
        h('button', { type: 'button', style: { ...styles.button, ...(busy ? styles.buttonDisabled : {}) }, disabled: busy, onClick: () => { setSummary(null); void load(); refreshList(); } }, t('refresh')),
        deletable.length > 0 && h('button', { type: 'button', style: { ...styles.button, ...(busy ? styles.buttonDisabled : {}) }, disabled: busy, onClick: () => setSelected(new Set(deletable.map((row) => row.sessionId))) }, t('selectAll')),
        selected.size > 0 && h('button', { type: 'button', style: { ...styles.button, ...(busy ? styles.buttonDisabled : {}) }, disabled: busy, onClick: () => setSelected(new Set()) }, t('clear')),
        h('button', {
          type: 'button',
          style: { ...styles.button, ...styles.buttonDanger, ...(chosen.length === 0 || busy ? styles.buttonDisabled : {}) },
          disabled: chosen.length === 0 || busy,
          onClick: openConfirm,
        }, `${t('deleteSelected')}${chosen.length > 0 ? ` (${chosen.length})` : ''}`)));

      if (rows === null) {
        body.push(h('div', { style: styles.list }, h('div', { style: { ...styles.row, ...styles.firstRow, cursor: 'default' } },
          t(loadError ? 'errLoad' : 'loading'))));
      } else if (rows.length === 0) {
        body.push(h('div', { style: styles.list }, h('div', { style: { ...styles.row, ...styles.firstRow, cursor: 'default' } }, t('empty'))));
      } else {
        body.push(h('div', { style: styles.list }, rows.map((row, index) => {
          const metaParts = [];
          const date = formatDate(row.createdAt);
          if (date !== '') metaParts.push(date);
          if (row.cwd) metaParts.push(row.cwd);
          if (typeof row.sizeBytes === 'number') metaParts.push(`${t('sizeLabel')} ${formatSize(row.sizeBytes)}`);
          if (row.children > 0) metaParts.push(`${row.children} ${t('childrenLabel')}`);
          const locked = !!row.active || !!row.badId;
          return h('div', {
            key: row.sessionId,
            style: { ...styles.row, ...(index === 0 ? styles.firstRow : {}), ...(locked ? { opacity: 0.6, cursor: 'default' } : {}) },
            onClick: () => { if (!locked) toggle(row.sessionId); },
          },
            h('input', {
              type: 'checkbox', style: styles.checkbox, checked: selected.has(row.sessionId), disabled: locked,
              'aria-label': t('rowSelect'),
              onClick: (event) => event.stopPropagation(),
              onChange: () => { if (!locked) toggle(row.sessionId); },
            }),
            h('span', { style: styles.rowTitle, title: row.sessionId }, row.title || t('untitled')),
            h('span', { style: styles.rowMeta, title: metaParts.join(' · ') }, metaParts.join(' · ')),
            row.active && h('span', { style: { ...styles.chip, ...styles.chipDanger } }, t('chipActive')),
            row.badId && h('span', { style: { ...styles.chip, ...styles.chipDanger } }, t('chipInvalid')),
            !row.persisted && !row.active && !row.badId && h('span', { style: styles.chip }, t('chipGone')));
        })));
      }

      return h('div', { style: styles.page }, h('div', { style: styles.inner }, body));
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'archive-purge: dictionaries');
        const t = ctx.locale.bind(NS);
        const refreshList = () => {
          try {
            const pending = ctx.sessions.refresh();
            if (pending && typeof pending.catch === 'function') pending.catch(() => {});
          } catch {
            // A stale sidebar row is cosmetic: the next list refresh clears it.
          }
        };
        const store = (() => {
          let value = null;
          const listeners = new Set();
          return {
            get: () => value,
            set(next) {
              value = next;
              for (const listener of [...listeners]) listener();
            },
            subscribe(listener) {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
          };
        })();
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t, store, refreshList }),
        }, PurgePage));
        // The dialog lives in the root overlay, never inside the page's scroll box.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'archive-purge.confirm',
          locale: NS,
          inject: () => ({ t, store }),
        }, OverlayDialog));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          label: () => t('panel'),
          locale: NS,
        }, PanelIcon));
      },
    };
  },
});
