window.__ModuleLoader__.load({
  id: 'dsh-agy-bridge-fork',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'dsh-agy-bridge';
    const dictionaries = {
      zh: {
        nav: 'Antigravity CLI', title: 'Antigravity CLI Bridge', intro: '从 DSH 模型选择器选择 Google Antigravity CLI，在当前工作区和 agy 对话。',
        refresh: '刷新', loading: '读取中…', updatedAt: '上次成功读取：{at}', saving: '正在保存…', saveSettings: '保存设置', savedSettings: '设置已保存。',
        status: '状态与额度', settings: '设置', toolActivity: '在对话中显示 agy 工具活动', toolActivityHint: '关闭后不显示工具进度行；权限询问和提示仍然显示。',
        version: '版本', login: '登录', signedIn: '已登录（额度读取成功）', signInRequired: '需要登录', unknown: '未确认',
        loginHelp: '请在终端运行 agy 或 agy acp --login，然后刷新。', process: 'ACP 进程', idle: '尚未启动（按需启动）', starting: '启动中', running: '运行中', stopped: '已退出（下次自动启动）',
        quota: '额度剩余', gemini: 'Gemini 模型', claudeGpt: 'Claude 和 GPT 模型', fiveHours: '5 小时', week: '每周', reset: '{at} 重置（本地时间）', resetUnused: '满额（尚未使用）',
        models: '模型显示管理', modelHint: '勾选要出现在 DSH 模型选择器中的模型。隐藏不影响已使用该模型的会话，至少保留一个。',
        visibleCount: '已选 {shown}/{total}', selectAll: '全选（恢复默认）', discardModels: '撤销修改', saveModels: '保存模型显示', savedModels: '模型显示已保存。',
        low: '低', medium: '中', high: '高', xhigh: '极高', fixedEffort: '固定档位：{effort}',
        mode: 'agy 模式', modeChoose: '默认（由 CLI 决定）', modeHelp: '仅切换 agy 的原生模式。Auto 可能在不询问的情况下执行操作。',
        default: '默认', 'accept-edits': '接受编辑', auto: '自动（可能不询问）', plan: '计划',
        executable: 'agy 可执行文件路径', executableHint: '留空先探测 ~/.local/bin/agy，再尝试系统 PATH。当前使用：{file}',
        interject: '插话', interjectHelp: 'agy 回答过程中发送消息时：排队＝等本轮结束再发；并入＝送进当前回合，agy 做完手头的工具后处理；打断＝立刻取消当前回合再发（会中断正在执行的工具）。', interjectQueue: '排队', interjectSteer: '并入', interjectCancel: '打断', quotaSection: 'agy 额度', quotaLabel: '额度', quotaRefresh: '刷新额度', quotaIdle: '未查询，点击刷新', quotaFailed: '额度读取失败', quotaUpdatedAt: '{at} 更新', quotaHour: '5小时', quotaWeek: '每周', quotaRemaining: '剩余 {percent}%',
        linkBroken: 'agy 会话链接已损坏：{why}。为避免多耗额度，不会自动新建 agy 会话。', rebuild: '重建对话', rebuilding: '正在确认…', rebuildApproved: '已允许重建：请重试上一条消息或重新发送，将新建 agy 会话并回放可见历史。',
        permissions: '子代理与权限设置', permissionsHint: '控制 agy 子代理的三级权限网关与审批超时，保存后立即生效，无需重启。',
        permBubble: '允许子代理出沙箱请求冒泡到父会话审批', permBubbleHint: '开启后，子代理访问工作区外路径或执行非只读命令时，会在主会话弹出一次性审批卡（不含永久允许）；关闭则直接拒绝。',
        permWsRead: '子代理工作区内只读操作自动放行', permWsReadHint: '自动允许子代理读取工作区内文件及执行安全只读命令（如 ls、rg、git status）。',
        permWsWrite: '子代理工作区内文件编辑自动放行', permWsWriteHint: '自动允许子代理创建和修改工作区内文件（不含删除类操作）；关闭后写操作将走冒泡审批或拒绝。',
        permAttachRead: '允许子代理只读访问 DSH 聊天附件目录', permAttachReadHint: '自动允许子代理读取 ~/.dsh/attachments 下的聊天截图与附件，无需每次弹卡审批。',
        permHardDeny: '子代理危险操作硬拦截（不冒泡）', permHardDenyHint: '直接拦截敏感凭证（.ssh、.env、.pem/.key 等）、git force push / reset --hard、提权及跨工作区删除，即使开启冒泡也不弹卡。',
        permTimeout: '权限审批等待超时（秒）', permTimeoutHint: '等待确认权限卡片的最长时间（15–600 秒），超时后自动拒绝。',
        savePermissions: '保存权限设置', savedPermissions: '权限设置已保存并生效。', resetPermissions: '恢复默认',
      },
      en: {
        nav: 'Antigravity CLI', title: 'Antigravity CLI Bridge', intro: 'Select Google Antigravity CLI in the DSH model picker to use agy in the current workspace.',
        refresh: 'Refresh', loading: 'Loading…', updatedAt: 'Last successful update: {at}', saving: 'Saving…', saveSettings: 'Save settings', savedSettings: 'Settings saved.',
        status: 'Status and quota', settings: 'Settings', toolActivity: 'Show agy tool activity in chat', toolActivityHint: 'Hide tool progress lines without hiding permission questions or notices.',
        version: 'Version', login: 'Sign-in', signedIn: 'Signed in (quota available)', signInRequired: 'Sign-in required', unknown: 'Not confirmed',
        loginHelp: 'Run agy or agy acp --login in a terminal, then refresh.', process: 'ACP process', idle: 'Not started (starts on demand)', starting: 'Starting', running: 'Running', stopped: 'Stopped (restarts on demand)',
        quota: 'Remaining quota', gemini: 'Gemini models', claudeGpt: 'Claude and GPT models', fiveHours: '5 hours', week: 'Weekly', reset: 'Resets {at} (local time)', resetUnused: 'Full (unused)',
        models: 'Model visibility', modelHint: 'Check the models you want in the DSH model picker. Hiding a model does not change existing sessions. Keep at least one visible.',
        visibleCount: '{shown} of {total} selected', selectAll: 'Select all (reset)', discardModels: 'Discard changes', saveModels: 'Save visibility', savedModels: 'Model visibility saved.',
        low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', fixedEffort: 'Fixed effort: {effort}',
        mode: 'agy mode', modeChoose: 'CLI default', modeHelp: 'Changes the native agy mode only. Auto may act without asking.',
        default: 'Default', 'accept-edits': 'Accept edits', auto: 'Auto (may not ask)', plan: 'Plan',
        executable: 'agy executable path', executableHint: 'Leave blank to try ~/.local/bin/agy first, then PATH. In use: {file}',
        interject: 'Interject', interjectHelp: 'When you send a message while agy is answering: Queue = send after the turn ends; Steer = join the running turn, agy handles it after its current tool; Cancel = cancel the turn now and send (interrupts a running tool).', interjectQueue: 'Queue', interjectSteer: 'Steer', interjectCancel: 'Cancel', quotaSection: 'agy Quota', quotaLabel: 'Quota', quotaRefresh: 'Refresh quota', quotaIdle: 'Click refresh to check', quotaFailed: 'Could not read quota', quotaUpdatedAt: 'Updated {at}', quotaHour: '5h', quotaWeek: 'Weekly', quotaRemaining: '{percent}% left',
        linkBroken: 'The agy session link is broken: {why}. To avoid extra quota use, no new agy session is created automatically.', rebuild: 'Rebuild conversation', rebuilding: 'Confirming…', rebuildApproved: 'Rebuild allowed: retry the last message or send again; a new agy session will be created with the visible history replayed.',
        permissions: 'Subagent & permission settings', permissionsHint: 'Configure the agy subagent permission gateway and approval timeout. Takes effect immediately after saving.',
        permBubble: 'Bubble out-of-workspace subagent requests to parent session', permBubbleHint: 'When enabled, out-of-workspace reads/writes or non-read-only commands show a one-shot approval card in the parent session (never allow-always); when disabled, they are denied.',
        permWsRead: 'Auto-allow workspace-local read-only operations', permWsReadHint: 'Automatically allow subagents to read files inside the workspace and run safe read-only commands (such as ls, rg, git status).',
        permWsWrite: 'Auto-allow workspace-local file edits', permWsWriteHint: 'Automatically allow subagents to create and edit files inside the workspace (excluding delete operations).',
        permAttachRead: 'Auto-allow read-only access to DSH chat attachments', permAttachReadHint: 'Automatically allow subagents to read uploaded screenshots and files under ~/.dsh/attachments without prompting.',
        permHardDeny: 'Hard-deny dangerous subagent actions (never bubble)', permHardDenyHint: 'Block sensitive credentials (.ssh, .env, .pem/.key, etc.), git force push / reset --hard, privilege escalation, and cross-workspace deletes outright.',
        permTimeout: 'Approval card timeout (seconds)', permTimeoutHint: 'Maximum wait time (15–600 s) before failing closed.',
        savePermissions: 'Save permissions', savedPermissions: 'Permission settings saved.', resetPermissions: 'Reset defaults',
      },
    };
    const css = `
      .dagy { color: var(--dsw-alias-label-primary); display:grid; gap:14px; width:100%; max-width:760px; font-size:13px; }
      .dagy h2,.dagy h3,.dagy h4,.dagy p,.dagy dl { margin:0; }
      .dagy h2 { font-size:18px; }.dagy h3 { font-size:14px; }.dagy h4 { font-size:13px; }
      .dagy p,.dagy small,.dagy dt { color:var(--dsw-alias-label-tertiary); line-height:1.5; }
      .dagy .dagy-card { padding:14px; border-radius:12px; border:1px solid var(--dsw-alias-settings-card-stroke); background:var(--dsw-alias-settings-card-fill); display:grid; gap:9px; min-width:0; }
      .dagy .dagy-row { display:flex; gap:10px; justify-content:space-between; align-items:center; flex-wrap:wrap; }
      .dagy .dagy-fields { display:flex; gap:12px 24px; flex-wrap:wrap; }.dagy dd {margin:2px 0 0; overflow-wrap:anywhere; }
      .dagy button,.dagy input[type=text],.dagy input[type=number],.dagy select { border:1px solid var(--dsw-alias-border-l3); border-radius:6px; padding:6px 10px; background:var(--dsw-alias-bg-layer-1); color:inherit; font:inherit; max-width:100%; }
      .dagy input[type=text] { box-sizing:border-box; flex:1 1 210px; min-width:0; }
      .dagy input[type=number] { box-sizing:border-box; width:96px; }
      .dagy input[type=checkbox] { accent-color:var(--dsw-alias-state-business-primary); flex:none; }
      .dagy button:enabled,.dagy input[type=checkbox]:enabled { cursor:pointer; }.dagy button:enabled:hover { background:var(--dsw-alias-interactive-bg-hover); }
      .dagy button:disabled { color:var(--dsw-alias-label-tertiary); }.dagy :focus-visible { outline:2px solid var(--dsw-alias-state-business-primary); outline-offset:2px; }
      .dagy progress { width:100%; height:8px; border:0; border-radius:8px; overflow:hidden; appearance:none; background:var(--dsw-alias-bg-layer-1); }
      .dagy progress::-webkit-progress-bar { background:var(--dsw-alias-bg-layer-1); }
      .dagy progress::-webkit-progress-value { background:var(--dsw-alias-state-business-primary); }.dagy progress::-moz-progress-bar { background:var(--dsw-alias-state-business-primary); }
      .dagy .dagy-cols { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr)); gap:14px; }
      .dagy .dagy-period { display:grid; gap:4px; margin-top:9px; }.dagy .dagy-error { color:var(--dsw-alias-state-error-primary); overflow-wrap:anywhere; }
      .dagy .dagy-setting { display:grid; gap:5px; padding-block:10px 4px; border-top:1px solid var(--dsw-alias-settings-card-stroke); }
      .dagy .dagy-list { list-style:none; padding:0; margin:0; }
      .dagy .dagy-list label { display:flex; gap:8px; align-items:center; padding:7px 0; border-top:1px solid var(--dsw-alias-settings-card-stroke); }
      .dagy .dagy-list label span { flex:1; overflow-wrap:anywhere; }
    `;
    let rpc;
    async function request(route, { signal, body } = {}) {
      if (!rpc) throw new Error('DSH 连接尚未就绪。');
      const result = await rpc.call(`/${NS}`, route, body ?? {}, signal);
      if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code });
      return result.value;
    }

    const autoResources = ['version', 'models'];
    const resources = ['version', 'quota', 'models'];
    const starting = (includeQuota = false) => ({
      version: { loading: true },
      models: { loading: true },
      quota: includeQuota ? { loading: true } : {},
    });
    let panelCache;
    function Panel({ t }) {
      const [data, setData] = React.useState(() => panelCache);
      const [feeds, setFeeds] = React.useState(() => starting(false));
      const [draft, setDraft] = React.useState({});
      const [permDraft, setPermDraft] = React.useState({});
      const [modelDraft, setModelDraft] = React.useState(null);
      const [refreshNo, refresh] = React.useReducer(value => value + 1, 0);
      const [pending, setPending] = React.useState('');
      const [status, setStatus] = React.useState();
      const pathId = React.useId();
      const timeoutId = React.useId();
      const activeRead = React.useRef();
      const manualQuota = React.useRef(false);
      React.useEffect(() => { if (data) panelCache = data; }, [data]);
      React.useEffect(() => {
        const controller = new AbortController();
        activeRead.current = controller;
        const { signal } = controller;
        const includeQuota = manualQuota.current;
        manualQuota.current = false;
        const targets = includeQuota ? resources : autoResources;
        setFeeds(starting(includeQuota));
        // The metadata endpoint reads only in-memory state. Once it settles,
        // each subprocess result is shown independently, with prior data intact.
        async function load() {
          try {
            const snapshot = await request('status', { signal });
            if (!signal.aborted) setData(snapshot);
          } catch (error) {
            if (!signal.aborted) setStatus({ error: error.message });
          }
          if (signal.aborted) return;
          for (const key of targets) {
            void request(key, { signal }).then(value => {
              if (signal.aborted) return;
              setData(data => ({ ...data, [key]: value }));
              setFeeds(feeds => ({ ...feeds, [key]: {} }));
            }, error => {
              if (!signal.aborted) setFeeds(feeds => ({ ...feeds, [key]: { error } }));
            });
          }
        }
        void load();
        return () => controller.abort();
      }, [refreshNo]);
      const settings = data?.settings;
      const executable = draft.executable ?? settings?.executable ?? '';
      const showToolActivity = draft.showToolActivity ?? settings?.showToolActivity ?? true;
      const settingsDirty = settings && (executable !== settings.executable || showToolActivity !== settings.showToolActivity);
      const defaultPerms = {
        subagentBubble: false, subagentAllowWorkspaceRead: true, subagentAllowWorkspaceWrite: true,
        subagentAllowAttachmentsRead: true, subagentHardDeny: true, timeoutSec: 120,
      };
      const savedPerms = { ...defaultPerms, ...(settings?.permissions ?? {}) };
      const perms = { ...savedPerms, ...permDraft };
      const parsedTimeout = Number(perms.timeoutSec);
      const timeoutValid = Number.isInteger(parsedTimeout) && parsedTimeout >= 15 && parsedTimeout <= 600;
      const permsDirty = settings && Object.keys(defaultPerms).some(key => (key === 'timeoutSec' ? parsedTimeout : perms[key]) !== savedPerms[key]);
      const permsDefault = Object.keys(defaultPerms).every(key => (key === 'timeoutSec' ? parsedTimeout : perms[key]) === defaultPerms[key]);
      const models = data?.models?.value ?? [];
      const hidden = new Set(modelDraft ?? models.filter(model => !model.visible).map(model => model.id));
      const shown = models.filter(model => !hidden.has(model.id)).length;
      const modelsDirty = models.some(model => model.visible === hidden.has(model.id));

      function chooseModel(id, checked) {
        const next = new Set(hidden);
        if (checked) next.delete(id); else next.add(id);
        setModelDraft([...next]);
      }
      async function saveSettings(event) {
        event.preventDefault();
        setPending('settings');
        setStatus(undefined);
        try {
          const { settings: value } = await request('settings', { body: { executable, showToolActivity } });
          setDraft({});
          const pathChanged = value.executable !== settings.executable;
          if (pathChanged) activeRead.current?.abort();
          setData(current => ({ ...current, settings: value, ...(pathChanged ? { version: null, quota: null, models: null } : {}) }));
          setStatus({ target: 'settings', label: 'savedSettings' });
          if (pathChanged) {
            setModelDraft(null);
            refresh();
          }
        } catch (error) { setStatus({ target: 'settings', error: error.message }); }
        finally { setPending(''); }
      }
      async function savePermissions(event) {
        event.preventDefault();
        if (!timeoutValid) return;
        setPending('permissions');
        setStatus(undefined);
        try {
          const payload = {
            subagentBubble: !!perms.subagentBubble,
            subagentAllowWorkspaceRead: !!perms.subagentAllowWorkspaceRead,
            subagentAllowWorkspaceWrite: !!perms.subagentAllowWorkspaceWrite,
            subagentAllowAttachmentsRead: !!perms.subagentAllowAttachmentsRead,
            subagentHardDeny: !!perms.subagentHardDeny,
            timeoutSec: parsedTimeout,
          };
          const { settings: value } = await request('settings', { body: { permissions: payload } });
          setPermDraft({});
          setData(current => ({ ...current, settings: value }));
          setStatus({ target: 'permissions', label: 'savedPermissions' });
        } catch (error) { setStatus({ target: 'permissions', error: error.message }); }
        finally { setPending(''); }
      }
      async function saveVisibility(event) {
        event.preventDefault();
        setPending('models');
        setStatus(undefined);
        try {
          const { settings: value } = await request('settings', { body: { hiddenModels: models.filter(model => hidden.has(model.id)).map(model => model.id) } });
          setData(current => ({ ...current, settings: value, models: { ...current.models, value: (current.models?.value ?? models).map(model => ({
            ...model, visible: !value.hiddenModels.includes(model.id),
          })) } }));
          setModelDraft(null);
          setStatus({ target: 'models', label: 'savedModels' });
        } catch (error) { setStatus({ target: 'models', error: error.message }); }
        finally { setPending(''); }
      }
      const error = message => h('p', { className: 'dagy-error', role: 'alert' }, message);
      const notice = value => value?.error ? error(value.error) : value?.label ? h('p', { role: 'status' }, t(value.label)) : null;
      const rows = data?.quota?.value ?? [];
      const login = feeds.quota.error?.code === 'AUTH' ? 'signInRequired' : feeds.quota.error ? 'unknown' : rows.length ? 'signedIn' : 'unknown';
      const field = (label, text) => h('div', null, h('dt', null, t(label)), h('dd', null, text));
      const busy = !!pending;
      const feedNotice = key => h(React.Fragment, null,
        feeds[key].loading && h('p', { role: 'status' }, t('loading')),
        feeds[key].error && error(feeds[key].error.message),
        data?.[key]?.updatedAt && (key !== 'version' || feeds[key].error)
          ? h('small', null, t('updatedAt', { at: new Date(data[key].updatedAt).toLocaleString() })) : null);
      return h('section', { className: 'dagy' }, h('style', null, css),
        h('header', null, h('h2', null, t('title')), h('p', null, t('intro'))),
        !status?.target && notice(status),
        h('section', { className: 'dagy-card' },
          h('div', { className: 'dagy-row' }, h('h3', null, t('status')),
            h('button', { type: 'button', disabled: busy || feeds.quota.loading || autoResources.every(key => feeds[key].loading), onClick: () => { manualQuota.current = true; setStatus(undefined); refresh(); } }, t('refresh'))),
          h('dl', { className: 'dagy-fields' },
            field('version', h(React.Fragment, null, data?.version?.value ?? '—', feedNotice('version'))),
            field('login', feeds.quota.loading && !rows.length ? '—' : t(login)),
            field('process', data?.process ? t(data.process) : '—')),
          login === 'signInRequired' && h('p', null, t('loginHelp')),
          h('h4', null, t('quota')), feedNotice('quota'),
          !rows.length && !feeds.quota.loading && !feeds.quota.error && h('p', null, t('quotaIdle')),
          !!rows.length && h('div', null, h('div', { className: 'dagy-cols' }, ['gemini', 'claudeGpt'].map(group => h('section', { key: group }, h('strong', null, t(group)),
            ...rows.filter(row => row.group === group).sort((a, b) => (a.period === 'fiveHours') - (b.period === 'fiveHours')).map(row => h('div', { className: 'dagy-period', key: row.period },
              h('div', { className: 'dagy-row' }, h('span', null, t(row.period)), h('strong', null, `${row.remaining}%`)),
              h('progress', { 'aria-label': `${t(row.group)} ${t(row.period)}`, value: row.remaining, max: 100 }),
              h('small', null, Date.parse(row.resetAt) > 0 ? t('reset', { at: new Date(row.resetAt).toLocaleString() }) : t('resetUnused'))))))))),
        h('section', { className: 'dagy-card' }, h('h3', null, t('settings')),
          h('form', { className: 'dagy-setting', onSubmit: saveSettings },
            h('label', { htmlFor: pathId }, t('executable')),
            h('div', { className: 'dagy-row' }, h('input', { id: pathId, type: 'text', value: executable, placeholder: '~/.local/bin/agy', disabled: busy || !settings, onChange: event => setDraft(value => ({ ...value, executable: event.target.value })) })),
            h('p', null, t('executableHint', { file: data?.resolvedExecutable ?? '—' })),
            h('label', { className: 'dagy-row' }, t('toolActivity'), h('input', { type: 'checkbox', role: 'switch', checked: showToolActivity, 'aria-checked': showToolActivity,
              disabled: busy || !settings, onChange: event => setDraft(value => ({ ...value, showToolActivity: event.target.checked })) })),
            h('p', null, t('toolActivityHint')),
            h('div', { className: 'dagy-row' }, h('button', { type: 'submit', disabled: !settingsDirty || busy }, t(pending === 'settings' ? 'saving' : 'saveSettings'))),
            status?.target === 'settings' && notice(status))),
        h('section', { className: 'dagy-card' }, h('h3', null, t('permissions')), h('p', null, t('permissionsHint')),
          h('form', { className: 'dagy-setting', onSubmit: savePermissions },
            ...[
              ['subagentBubble', 'permBubble', 'permBubbleHint'],
              ['subagentAllowWorkspaceRead', 'permWsRead', 'permWsReadHint'],
              ['subagentAllowWorkspaceWrite', 'permWsWrite', 'permWsWriteHint'],
              ['subagentAllowAttachmentsRead', 'permAttachRead', 'permAttachReadHint'],
              ['subagentHardDeny', 'permHardDeny', 'permHardDenyHint'],
            ].map(([key, labelKey, hintKey]) => h(React.Fragment, { key },
              h('label', { className: 'dagy-row' }, t(labelKey), h('input', {
                type: 'checkbox', role: 'switch', checked: !!perms[key], 'aria-checked': !!perms[key],
                disabled: busy || !settings, onChange: event => setPermDraft(value => ({ ...value, [key]: event.target.checked })),
              })),
              h('p', null, t(hintKey)))),
            h('div', { className: 'dagy-row' },
              h('label', { htmlFor: timeoutId }, t('permTimeout')),
              h('input', {
                id: timeoutId, type: 'number', min: 15, max: 600, step: 1, value: perms.timeoutSec,
                disabled: busy || !settings,
                onChange: event => setPermDraft(value => ({ ...value, timeoutSec: event.target.value })),
              })),
            h('p', null, t('permTimeoutHint')),
            h('div', { className: 'dagy-row' },
              h('button', { type: 'submit', disabled: !permsDirty || !timeoutValid || busy }, t(pending === 'permissions' ? 'saving' : 'savePermissions')),
              h('button', { type: 'button', disabled: permsDefault || busy || !settings, onClick: () => setPermDraft(defaultPerms) }, t('resetPermissions'))),
            status?.target === 'permissions' && notice(status))),
        h('form', { className: 'dagy-card', onSubmit: saveVisibility }, h('h3', null, t('models')), h('p', null, t('modelHint')),
          feedNotice('models'),
          !!models.length && h(React.Fragment, null,
            h('div', { className: 'dagy-row' }, h('p', { role: 'status' }, t('visibleCount', { shown, total: models.length })),
              h('button', { type: 'button', disabled: busy || shown === models.length, onClick: () => setModelDraft([]) }, t('selectAll'))),
            h('ul', { className: 'dagy-list' }, ...models.map(model => {
              const checked = !hidden.has(model.id);
              const levels = model.levels.length === 1 ? t('fixedEffort', { effort: t(model.levels[0]) }) : model.levels.map(level => t(level)).join(' / ');
              return h('li', { key: model.id }, h('label', null,
                h('input', { type: 'checkbox', checked, disabled: busy || checked && shown === 1, onChange: event => chooseModel(model.id, event.target.checked) }),
                h('span', null, model.name), levels && h('small', null, levels)));
            })),
            h('div', { className: 'dagy-row' },
              h('button', { type: 'submit', disabled: !modelsDirty || !shown || busy }, t(pending === 'models' ? 'saving' : 'saveModels')),
              h('button', { type: 'button', disabled: !modelsDirty || busy, onClick: () => setModelDraft(null) }, t('discardModels')))),
          status?.target === 'models' && notice(status)));
    }

    function ModeSelect({ t, sessionId, projection, running }) {
      const [mode, setMode] = React.useState();
      const [saving, setSaving] = React.useState(false);
      const [error, setError] = React.useState();
      const [refreshNo, refresh] = React.useReducer(value => value + 1, 0);
      const reading = React.useRef();
      React.useEffect(() => {
        const controller = new AbortController();
        reading.current = controller;
        request('mode', { body: { sessionId }, signal: controller.signal }).then(
          value => { if (!controller.signal.aborted) { setMode(value); setError(undefined); } },
          cause => { if (!controller.signal.aborted) setError(cause.message); },
        );
        return () => controller.abort();
      }, [sessionId, projection, running, refreshNo]);
      if (!mode?.available) return projection === 'agy' && error ? h('span', { role: 'alert' }, error) : null;
      async function change(event) {
        const selected = event.target.value;
        reading.current?.abort();
        setSaving(true);
        setError(undefined);
        try { setMode(await request('mode', { body: { sessionId, mode: selected } })); }
        catch (cause) { setError(cause.message); }
        finally { setSaving(false); }
      }
      return h('div', { className: 'dagy-mode' },
        h('style', null, '.dagy-mode{display:flex;gap:4px;align-items:center;color:var(--dsw-alias-label-tertiary);font-size:12px}.dagy-mode select{max-width:135px;padding:2px 4px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}.dagy-mode select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary)}.dagy-mode [role=alert]{color:var(--dsw-alias-state-error-primary)}'),
        h('label', { title: t('modeHelp') }, 'agy ', h('select', { 'aria-label': t('mode'), value: mode.mode ?? '', disabled: saving, onFocus: refresh, onChange: change },
          h('option', { value: '', disabled: true }, t('modeChoose')), ...mode.modes.map(name => h('option', { key: name, value: name }, t(name))))),
        error && h('span', { role: 'alert', title: error }, error));
    }

    function ComposerMode({ t, sessionId, useSession, useProjection }) {
      const provider = useProjection('modelSelection', state => (state?.next ?? state?.lastUsed)?.provider);
      const running = useSession(state => state.running);
      const delegated = useSession(state => state.subagent != null);
      return !sessionId || delegated || provider && provider !== 'agy' ? null : h(ModeSelect, { key: sessionId, t, sessionId, projection: provider, running });
    }

    const QUOTA_MOUNT_TTL_MS = 180_000;
    const QUOTA_TURN_THROTTLE_MS = 60_000;
    const QUOTA_FAIL_COOLDOWN_MS = 60_000;
    const QUOTA_TURN_DELAY_MS = 2_000;
    let quotaCache, quotaInflight, quotaFailedAt = 0;
    function loadQuota({ force = false, maxAge = QUOTA_MOUNT_TTL_MS } = {}) {
      const now = Date.now();
      if (!force) {
        if (quotaCache && now - quotaCache.at < maxAge) return Promise.resolve(quotaCache);
        if (quotaFailedAt && now - quotaFailedAt < QUOTA_FAIL_COOLDOWN_MS) return Promise.resolve(undefined);
      }
      quotaInflight ??= request('quota').then(
        result => {
          quotaFailedAt = 0;
          return (quotaCache = { rows: result.value, at: Date.now() });
        },
        error => {
          quotaFailedAt = Date.now();
          throw error;
        },
      ).finally(() => { quotaInflight = undefined; });
      return quotaInflight;
    }
    const quotaCss = `
      .dagy-qp { display:grid; gap:8px; padding:4px 6px 2px; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:17px; }
      .dagy-qp-group { display:grid; gap:5px; transition:opacity .15s; }
      .dagy-qp-group[data-dim] { opacity:.62; }
      .dagy-qp-name { color:var(--dsw-alias-label-primary); font-weight:600; font-size:12px; line-height:16px; }
      .dagy-qp-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:8px; }
      .dagy-qp-item { display:grid; gap:3px; min-width:0; }
      .dagy-qp-row { display:flex; align-items:baseline; justify-content:space-between; gap:4px; }
      .dagy-qp-period { color:var(--dsw-alias-label-tertiary); font-size:11px; white-space:nowrap; }
      .dagy-qp-num { font-variant-numeric:tabular-nums; font-weight:600; font-size:12px; }
      .dagy-qp-track { height:4px; border-radius:999px; background:var(--dsw-alias-interactive-bg-hover); overflow:hidden; }
      .dagy-qp-fill { height:100%; border-radius:inherit; transition:width .2s ease; }
      .dagy-qp-bar { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:22px; }
      .dagy-qp-meta { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--dsw-alias-label-tertiary); font-size:11px; }
      .dagy-qp-idle { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--dsw-alias-label-tertiary); font-size:12px; }
      .dagy-qp-err { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--dsw-alias-state-error-primary); font-size:11px; }
      .dagy-qp-btn { display:inline-grid; place-items:center; width:22px; height:22px; flex:none; padding:0; border:0; border-radius:6px; background:transparent; color:var(--dsw-alias-label-tertiary); cursor:pointer; }
      .dagy-qp-btn:hover:enabled { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
      .dagy-qp-btn:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary); }
      .dagy-qp-btn:disabled { cursor:default; }
      .dagy-qp-btn[data-busy] svg { animation:dagy-spin 1s linear infinite; }
      @keyframes dagy-spin { to { transform:rotate(360deg); } }
    `;
    const quotaColor = remaining => remaining < 10 ? 'var(--dsw-alias-state-error-primary)' : remaining < 30 ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-state-success-primary)';

    function QuotaCard({ t, sessionId, model, running }) {
      const [data, setData] = React.useState(() => quotaCache);
      const [error, setError] = React.useState();
      const [loading, setLoading] = React.useState(false);
      const alive = React.useRef(true);
      const prevRun = React.useRef({ sessionId, running });
      React.useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; };
      }, []);
      const load = React.useCallback(({ force = false, maxAge = QUOTA_MOUNT_TTL_MS } = {}) => {
        const now = Date.now();
        if (!force) {
          if (quotaCache && now - quotaCache.at < maxAge) {
            setData(quotaCache);
            return;
          }
          if (quotaFailedAt && now - quotaFailedAt < QUOTA_FAIL_COOLDOWN_MS) return;
        }
        setLoading(true);
        setError(undefined);
        loadQuota({ force, maxAge }).then(
          value => { if (alive.current) { if (value) setData(value); setError(undefined); } },
          cause => { if (alive.current) setError(cause.message); },
        ).finally(() => { if (alive.current) setLoading(false); });
      }, []);
      React.useEffect(() => {
        load({ force: false, maxAge: QUOTA_MOUNT_TTL_MS });
      }, [load]);
      React.useEffect(() => {
        const prev = prevRun.current;
        prevRun.current = { sessionId, running };
        if (prev.sessionId !== sessionId || !prev.running || running) return undefined;
        const timer = setTimeout(() => load({ force: false, maxAge: QUOTA_TURN_THROTTLE_MS }), QUOTA_TURN_DELAY_MS);
        return () => clearTimeout(timer);
      }, [sessionId, running, load]);
      const current = /gemini/i.test(model ?? '') ? 'gemini' : /claude|gpt|opus|sonnet/i.test(model ?? '') ? 'claudeGpt' : undefined;
      const rows = data?.rows ?? [];
      const refreshBtn = h('button', { type: 'button', className: 'dagy-qp-btn', title: t('quotaRefresh'), 'aria-label': t('quotaRefresh'), disabled: loading, ...(loading ? { 'data-busy': '' } : {}), onClick: () => load({ force: true }) },
        h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('path', { d: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7' })));
      const updatedLabel = data?.at ? new Date(data.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      return h('div', { className: 'dagy-qp', role: 'group', 'aria-label': t('quotaLabel') },
        h('style', null, quotaCss),
        !!rows.length && ['gemini', 'claudeGpt'].map(group => {
          const items = rows.filter(row => row.group === group).sort((a, b) => (a.period === 'week') - (b.period === 'week'));
          if (!items.length) return null;
          return h('div', { key: group, className: 'dagy-qp-group', ...(current && current !== group ? { 'data-dim': '' } : {}) },
            h('span', { className: 'dagy-qp-name' }, t(group === 'gemini' ? 'gemini' : 'claudeGpt').replace(/ ?(模型|models)$/i, '')),
            h('div', { className: 'dagy-qp-grid' },
              items.map(row => {
                const color = quotaColor(row.remaining);
                const pct = Math.max(0, Math.min(100, Number(row.remaining) || 0));
                const tip = `${t(row.period === 'week' ? 'week' : 'fiveHours')} · ${Date.parse(row.resetAt) > 0 ? t('reset', { at: new Date(row.resetAt).toLocaleString() }) : t('resetUnused')}`;
                return h('div', { key: row.period, className: 'dagy-qp-item', title: tip },
                  h('div', { className: 'dagy-qp-row' },
                    h('span', { className: 'dagy-qp-period' }, t(row.period === 'week' ? 'quotaWeek' : 'quotaHour')),
                    h('span', { className: 'dagy-qp-num', style: { color } }, `${row.remaining}%`)),
                  h('div', { className: 'dagy-qp-track', 'aria-hidden': true },
                    h('div', { className: 'dagy-qp-fill', style: { width: `${pct}%`, background: color } })));
              })));
        }),
        h('div', { className: 'dagy-qp-bar' },
          error ? h('span', { className: 'dagy-qp-err', role: 'alert', title: error }, t('quotaFailed'))
            : loading ? h('span', { className: 'dagy-qp-meta' }, t('loading'))
              : !rows.length ? h('span', { className: 'dagy-qp-idle' }, t('quotaIdle'))
                : updatedLabel ? h('span', { className: 'dagy-qp-meta', title: new Date(data.at).toLocaleString() }, t('quotaUpdatedAt', { at: updatedLabel }))
                  : h('span'),
          refreshBtn));
    }

    function QuotaSection({ t, sessionId, useSession, useProjection }) {
      const provider = useProjection('modelSelection', state => (state?.next ?? state?.lastUsed)?.provider);
      const model = useProjection('modelSelection', state => (state?.next ?? state?.lastUsed)?.model);
      const preset = useProjection('agentPreset', state => state);
      const running = useSession(state => state.running);
      const delegated = useSession(state => state.subagent != null);
      return !sessionId || delegated || provider !== 'agy' && preset !== 'agy' ? null : h(QuotaCard, { t, sessionId, model, running });
    }

    function LinkBanner({ t, sessionId, useSession, useProjection }) {
      const provider = useProjection('modelSelection', state => (state?.next ?? state?.lastUsed)?.provider);
      const preset = useProjection('agentPreset', state => state);
      const running = useSession(state => state.running);
      const delegated = useSession(state => state.subagent != null);
      const show = !!sessionId && !delegated && (provider === 'agy' || preset === 'agy');
      const [link, setLink] = React.useState();
      const [busy, setBusy] = React.useState(false);
      const [error, setError] = React.useState();
      React.useEffect(() => {
        if (!show) return undefined;
        const controller = new AbortController();
        request('link', { body: { sessionId }, signal: controller.signal }).then(
          value => { if (!controller.signal.aborted) setLink(value); }, () => {});
        return () => controller.abort();
      }, [show, sessionId, running]);
      if (!show || !link?.broken) return null;
      async function rebuild() {
        setBusy(true);
        setError(undefined);
        try { setLink(await request('rebuild', { body: { sessionId } })); }
        catch (cause) { setError(cause.message); }
        finally { setBusy(false); }
      }
      return h('div', { className: 'dagy-link', role: 'alert' },
        h('style', null, '.dagy-link{display:flex;align-items:center;gap:10px;flex-wrap:wrap;box-sizing:border-box;width:calc(100% - 2 * var(--dsh-composer-side-clearance, 16px));max-width:var(--dsh-composer-card-max-width, 952px);margin:0 auto 6px;padding:8px 14px;border-radius:10px;border:1px solid var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.5}.dagy-link span{flex:1 1 260px;min-width:0;overflow-wrap:anywhere}.dagy-link button{flex:none;padding:4px 12px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;cursor:pointer}.dagy-link button:hover:enabled{background:var(--dsw-alias-interactive-bg-hover)}.dagy-link button:disabled{cursor:default;color:var(--dsw-alias-label-tertiary)}.dagy-link button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary)}.dagy-link .dagy-error{color:var(--dsw-alias-state-error-primary)}'),
        h('span', null, link.approved ? t('rebuildApproved') : t('linkBroken', { why: link.broken })),
        !link.approved && h('button', { type: 'button', disabled: busy, onClick: rebuild }, t(busy ? 'rebuilding' : 'rebuild')),
        error && h('span', { className: 'dagy-error' }, error));
    }

    const interjectCache = new Map();
    function InterjectSelect({ t, sessionId, useSession, useProjection }) {
      const provider = useProjection('modelSelection', state => (state?.next ?? state?.lastUsed)?.provider);
      const preset = useProjection('agentPreset', state => state);
      const delegated = useSession(state => state.subagent != null);
      const [mode, setMode] = React.useState(() => interjectCache.get(sessionId) ?? 'queue');
      const [error, setError] = React.useState();
      const show = !!sessionId && !delegated && (provider === 'agy' || preset === 'agy');
      React.useEffect(() => {
        if (!show) return undefined;
        const controller = new AbortController();
        request('interject', { body: { sessionId }, signal: controller.signal }).then(
          value => { interjectCache.set(sessionId, value.mode); setMode(value.mode); },
          () => {},
        );
        return () => controller.abort();
      }, [show, sessionId]);
      if (!show) return null;
      async function change(event) {
        const next = event.target.value;
        const before = mode;
        setMode(next);
        setError(undefined);
        try {
          const value = await request('interject', { body: { sessionId, mode: next } });
          interjectCache.set(sessionId, value.mode);
          setMode(value.mode);
        } catch (cause) { setMode(before); setError(cause.message); }
      }
      return h('label', { className: 'dagy-interject', title: error ?? t('interjectHelp') },
        h('style', null, '.dagy-interject{display:flex;gap:4px;align-items:center;color:var(--dsw-alias-label-tertiary);font-size:12px}.dagy-interject select{max-width:90px;padding:2px 4px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit}.dagy-interject select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary)}'),
        t('interject'), h('select', { 'aria-label': t('interject'), value: mode, onChange: change },
          ['queue', 'steer', 'cancel'].map(name => h('option', { key: name, value: name }, t(`interject${name[0].toUpperCase()}${name.slice(1)}`)))));
    }

    function SectionIcon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3, y: 5, width: 18, height: 14, rx: 3 }), h('path', { d: 'm7 9 3 3-3 3m6 0h4' }));
    }

    return {
      inject: ['slots', 'locale', 'uiSession', 'connection'],
      apply(ctx) {
        rpc = ctx.connection.rpc;
        ctx.effect(() => ctx.locale.register(NS, dictionaries));
        const t = ctx.locale.bind(NS);
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: NS, order: 60, locale: NS, label: () => t('nav'),
        }, Panel));
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id: NS,
        }, SectionIcon));
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: `${NS}-mode`, order: 60, locale: NS,
        }, ComposerMode));
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: `${NS}-interject`, order: 61, locale: NS,
        }, InterjectSelect));
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock', id: `${NS}-link`, order: 20, locale: NS,
        }, LinkBanner));
        ctx.slots.inject('conversation.session.panel.section', () => {
          try {
            return ctx.slots.register({
              name: 'conversation.session.panel.section', id: `${NS}-quota`, order: 20, locale: NS, label: () => t('quotaSection'),
            }, QuotaSection);
          } catch { return () => {}; }
        });
      },
    };
  },
});
