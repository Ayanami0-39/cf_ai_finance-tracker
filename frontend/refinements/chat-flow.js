/* Per-message cancellation and stable command IDs preserve financial effects on resend. */
const FiscusChatState = (() => {
  let entries = new Map(); const listeners = new Set();
  const publish = () => { entries = new Map(entries); for (const listener of listeners) listener(entries); };
  return { get entries() { return entries; }, key(scope, username, id) { return JSON.stringify([scope,username,id]); },
    set(key, value) { entries.set(key, value); publish(); },
    finish(key, requestId, phase) { const current=entries.get(key); if(current?.requestId===requestId){entries.set(key,{...current,phase,controller:null});publish();} },
    contextChanged() { for (const [key,entry] of entries) {const [scope,username]=JSON.parse(key);if(scope!==Yi?.scopeId||username!==Yi?.username){entry.controller?.abort();entries.delete(key);}}publish(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
})();
window.addEventListener('fiscus:chat-context-changed',()=>FiscusChatState.contextChanged());
function FiscusMergeMessages(incoming,current,scopeId,username) {
  const map=new Map(incoming.map(message=>[message.id,message]));
  for(const message of current){if(!message.requestId||message.scopeId!==scopeId||message.byId!==username)continue;const remote=map.get(message.id);if(!remote||(message.attemptNo||0)>(remote.attemptNo||0)||(!message.transient&&message.requestId===remote.requestId&&(message.updatedAt||0)>(remote.updatedAt||0)))map.set(message.id,message);}
  const cancelled=new Set([...FiscusChatState.entries].filter(([key])=>{const [scope,owner]=JSON.parse(key);return scope===scopeId&&owner===username;}).map(([,entry])=>entry.supersededReplyId).filter(Boolean));
  return [...map.values()].filter(message=>(!cancelled.has(message.id)||(message.replyTo&&map.get(message.replyTo)?.requestId===message.requestId))&&(message.role!=='ai'||!message.replyTo||(!map.has(message.replyTo)||map.get(message.replyTo)?.requestId===message.requestId))).sort((a,b)=>a.timestamp-b.timestamp||a.id.localeCompare(b.id));
}
let fiscusValidatedBootstrap;
async function FiscusGetBootstrap() {
  const account = Jo();
  const snapshot = Fw();
  const scope = snapshot?.family?.scopeId || snapshot?.account?.scopeId;
  const reusable = snapshot?.account?.username === account?.username && !!scope &&
    snapshot.completeLedger && Number.isSafeInteger(snapshot.expenseVersion);
  const params = reusable ? '?' + new URLSearchParams({
    expenseScope: scope, expenseVersion: String(snapshot.expenseVersion),
  }) : '';
  let result = await ot('/bootstrap' + params, { retries: 1 });
  if (result.expenseUnchanged) {
    if (reusable && result.account?.username === account?.username &&
        (result.family?.scopeId || result.account.scopeId) === scope) {
      result = { ...result, expenses: snapshot.expenses };
    } else {
      result = await ot('/bootstrap', { retries: 1 });
    }
  }
  if (result.success && Number.isSafeInteger(result.expenseVersion) && Array.isArray(result.expenses)) {
    fiscusValidatedBootstrap = {
      scope: result.family?.scopeId || result.account.scopeId, username: result.account.username,
      expenseVersion: result.expenseVersion, ledger: JSON.stringify(result.expenses),
    };
  }
  return result;
}

function FiscusSaveBootstrap(snapshot) {
  try {
    const scope = snapshot.family?.scopeId || snapshot.account.scopeId;
    const version = fiscusValidatedBootstrap;
    const expenseVersion = version?.scope === scope && version.username === snapshot.account.username &&
      version.ledger === JSON.stringify(snapshot.expenses) ? version.expenseVersion : undefined;
    localStorage.setItem(av, JSON.stringify({ ...snapshot, version: 3, completeLedger: true, expenseVersion, savedAt: Date.now() }));
  } catch {
    // Preserve the previous snapshot if storage is full or unavailable.
  }
}

async function FiscusSubmitChat(body, signal, onEvent) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 45000);
  try {
    const options = Xt('POST', body);
    options.headers.Accept = 'application/x-ndjson';
    const response = await fetch(ef + '/voice-command', {...options, credentials:nf, signal:controller.signal});
    if (!response.headers.get('Content-Type')?.includes('application/x-ndjson')) {
      const result = await response.json();
      if (response.status === 401) {
        try { localStorage.removeItem('account_info'); } catch { /* Storage may be unavailable. */ }
        window.dispatchEvent(new CustomEvent('fiscus:session-expired'));
      }
      if (response.status >= 500) throw new Error('Command could not be confirmed');
      return response.ok ? result : {...result, success:false, needsReview:!result.safeToRetry};
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const {value, done} = await reader.read();
      if (done) throw new Error('Command stream ended before the result');
      buffer += decoder.decode(value, {stream:true});
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const event = JSON.parse(buffer.slice(0,newline));
        buffer = buffer.slice(newline + 1);
        if (event.type === 'result') return event.result;
        onEvent(event);
      }
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

async function FiscusRunChat(context, text, previous, completedResult) {
  const {account,scopeId,contextRef}=context;
  if (!account || (!context.canWrite && !previous) || !scopeId) return;
  if (previous && previous.byId && previous.byId !== account.username) return;
  const id=previous?.id || crypto.randomUUID(), key=FiscusChatState.key(scopeId,account.username,id);
  const last=FiscusChatState.entries.get(key); last?.controller?.abort();
  const requestId=crypto.randomUUID(), attemptNo=Math.max(previous?.attemptNo || 0,last?.attemptNo || 0)+1;
  const controller=new AbortController();
  const message={...(previous || {}),id,role:'user',content:text,timestamp:previous?.timestamp || Date.now(),by:previous?.by || account.displayName,byId:account.username,clientMutationId:previous?.clientMutationId || id,attemptNo,requestId,scopeId};
  const active=()=>!controller.signal.aborted && FiscusChatState.entries.get(key)?.requestId===requestId && contextRef.current?.scopeId===scopeId && contextRef.current?.username===account.username;
  const setPhase=phase=>{if(active())FiscusChatState.set(key,{...FiscusChatState.entries.get(key),phase});};
  const index=context.messages.findIndex(item=>item.id===id),next=context.messages[index+1];
  const hintedReply=previous&&scopeId===account.scopeId&&next?.role==='ai'&&!next.replyTo?next.id:undefined;
  FiscusChatState.set(key,{requestId,attemptNo,controller,phase:'saving',supersededReplyId:hintedReply});
  context.setMessages(items=>previous ? items.map(item=>item.id===id?message:item).filter(item=>item.replyTo!==id&&item.id!==hintedReply) : [...items,message]);
  const enqueue=async()=>{const queued=(await FiscusLedger.readQueue()).some(entry=>entry.clientMutationId===message.clientMutationId&&entry.username===account.username&&entry.scopeId===scopeId);if(!queued)await n0(text,{idempotencyKey:message.clientMutationId,memberName:account.displayName,memberId:account.username,username:account.username,scopeId,chatMessage:message});context.onQueue(await qi());};
  if (!context.online && !completedResult) {
    try {await enqueue();setPhase('queued');}
    catch {setPhase('error');}
    return;
  }
  context.pendingCounter.current++;context.setLoading(true);
  let waitingForResult = true;
  const stopWaiting = () => {
    if (!waitingForResult) return;
    waitingForResult = false;
    context.pendingCounter.current = Math.max(0, context.pendingCounter.current - 1);
    context.setLoading(context.pendingCounter.current > 0);
  };
  let previewShown = false;
  const placeReply = reply => context.setMessages(items => {
    const next = items.filter(item => item.id !== reply.id && item.replyTo !== id);
    let index = next.findIndex(item => item.id === id);
    if (index < 0) {
      next.push(message);
      index = next.length - 1;
    }
    next.splice(index + 1, 0, reply);
    return next;
  });
  try {
    if (completedResult) {
      const prepared = await ot('/chat/'+encodeURIComponent(scopeId),{...Xt('POST',message),signal:controller.signal});
      if (!prepared?.success) throw new Error('Message could not be saved');
    }
    if (!active()) return;
    setPhase('waiting');
    const result = completedResult || await FiscusSubmitChat({
      userId: scopeId, input: text, commandId: message.clientMutationId, idempotencyKey: message.clientMutationId,
      resend: Boolean(previous), readOnlyResend: !context.canWrite, chatMessage: message
    }, controller.signal, event => {
      if (!active()) return;
      if (event.type === 'prepared' && event.supersededReplyId) {
        FiscusChatState.set(key,{...FiscusChatState.entries.get(key),supersededReplyId:event.supersededReplyId});
        context.setMessages(items => items.filter(item => item.id !== event.supersededReplyId));
      }
      if (event.type === 'parsed') {
        previewShown = true;
        setPhase('writing');
        stopWaiting();
        const label = window.FiscusUI.translate('正在入账');
        const detail = event.preview.count > 1
          ? `${event.preview.count} ${window.FiscusUI.translate('笔记录')}`
          : `${event.preview.merchant} ¥${event.preview.amount}`;
        placeReply({id:'reply:'+id, transient:true, role:'ai', replyTo:id, requestId, attemptNo, byId:account.username, scopeId,
          timestamp:message.timestamp+0.1, content:`${detail} · ${label} · ${window.FiscusUI.translate(scopeId === account.scopeId ? '个人账本' : '家庭账本')}`});
      }
    });
    if (!active()) return;
    const reply={id:'reply:'+id,role:'ai',replyTo:id,requestId,attemptNo,content:result.message || result.error || '请求未完成，请检查记录后重试',timestamp:message.timestamp+0.1,updatedAt:Date.now(),parsedBy:result.parsedBy,byId:account.username,scopeId,needsReview:Boolean(result.needsReview)};
    if (result.draft) reply.pendingDraft = true;
    if (Array.isArray(result.data?.entryResults)) reply.entryResults = result.data.entryResults;
    if(result.data?.expense)reply.expense={...result.data.expense,explanation:result.data.explanation};
    placeReply(reply);
    const expenses = result.data?.expenses || (result.data?.expense ? [result.data.expense] : []);
    if (expenses.length) context.applyExpenses(expenses);
    if (result.commandKind === 'DELETE_EXPENSE' || result.needsReview) {
      Promise.resolve(context.refresh(scopeId)).catch(() => {});
    }
    if (expenses.length || result.commandKind === 'DELETE_EXPENSE') {
      Promise.resolve(context.refreshOther()).catch(() => {});
    }
    setPhase(result.needsReview?'review':result.success===false?'error':'done');
    stopWaiting();
    if (result.replySaved) return;
    try {
      const saved = await ot('/chat/'+encodeURIComponent(scopeId), {...Xt('POST',reply),signal:controller.signal});
      if (!saved?.success) throw new Error('Reply could not be saved');
    } catch {
      // The financial result is already known. A chat save failure must never enqueue the command.
      setPhase('reply-save-error');
      return;
    }
  } catch(error) {
    if(!active())return;
    if (previewShown) {
      setPhase('review');
      placeReply({ id:'reply:'+id, transient:true, role:'ai', replyTo:id, requestId, attemptNo, byId:account.username, scopeId,
        timestamp:message.timestamp+0.1, content:window.FiscusUI.translate('入账结果未能确认，请先检查账单') });
      return;
    }
    if(error.status>=400&&error.status<500){setPhase('review');return;}
    try {await enqueue();setPhase('queued');}
    catch {setPhase('error');}
  } finally {
    FiscusChatState.finish(key,requestId,FiscusChatState.entries.get(key)?.phase==='waiting'?'error':FiscusChatState.entries.get(key)?.phase);
    stopWaiting();
  }
}
function FiscusMessageActions({message,children}) {
  const [entries,setEntries]=T.useState(FiscusChatState.entries),[open,setOpen]=T.useState(false),[seconds,setSeconds]=T.useState(0);
  const gesture=T.useRef(null),opener=T.useRef(null),menu=T.useRef(null),t=window.FiscusUI.translate;
  const account=Jo(),scope=Yi?.scopeId || account?.scopeId;
  const own=message.role==='user' && (message.byId===account?.username || (!message.byId && scope===account?.scopeId));
  const key=FiscusChatState.key(scope,account?.username,message.id),entry=entries.get(key);
  const currentEntry=entry?.requestId===message.requestId?entry:null;
  const pending=currentEntry && ['saving','waiting'].includes(entry.phase);
  T.useEffect(()=>FiscusChatState.subscribe(setEntries),[]);
  T.useEffect(()=>{if(!pending)return;setSeconds(0);const start=Date.now(),timer=setInterval(()=>setSeconds(Math.floor((Date.now()-start)/1000)),1000);return()=>clearInterval(timer);},[pending,entry?.requestId]);
  const clear=()=>{if(gesture.current)clearTimeout(gesture.current.timer);gesture.current=null;};
  T.useEffect(()=>()=>clear(),[]);
  T.useEffect(()=>{if(!open)return;opener.current=document.activeElement;menu.current?.querySelector('button')?.focus();const close=event=>{if(event.key==='Escape'){event.preventDefault();setOpen(false);return;}const buttons=[...menu.current.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End','Tab'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+((event.key==='ArrowUp'||(event.key==='Tab'&&event.shiftKey))?-1:1)+buttons.length)%buttons.length;buttons[next]?.focus();}};window.addEventListener('keydown',close);return()=>{window.removeEventListener('keydown',close);if(opener.current?.isConnected)opener.current.focus({preventScroll:true});};},[open]);
  const resend=()=>{setOpen(false);window.dispatchEvent(new CustomEvent('fiscus:resend-message',{detail:{message,scopeId:scope,username:account?.username}}));};
  return v.jsxs('div',{className:'fiscus-message-actions'+(own?' fiscus-message-own':''),tabIndex:own?0:undefined,'aria-label':own?t('用户消息，长按可重新发送'):undefined,'aria-haspopup':own?'menu':undefined,
    onPointerDown:event=>{if(!own||event.button!==0||event.target.closest('button,a,input'))return;clear();gesture.current={x:event.clientX,y:event.clientY,timer:setTimeout(()=>{setOpen(true);gesture.current=null;},500)};},
    onPointerMove:event=>{if(gesture.current&&Math.hypot(event.clientX-gesture.current.x,event.clientY-gesture.current.y)>10)clear();},onPointerUp:clear,onPointerCancel:clear,onPointerLeave:clear,
    onContextMenu:event=>{if(own){event.preventDefault();clear();setOpen(true);}},onKeyDown:event=>{if(own&&(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))){event.preventDefault();setOpen(true);}},children:[children,
    own&&currentEntry&&!['done','queued','writing'].includes(entry.phase)&&v.jsx('p',{className:'fiscus-chat-request-status',role:'status',children:[t(entry.phase==='writing'?'正在入账':entry.phase==='saving'?'正在保存消息':entry.phase==='queued'?'已存于此设备':entry.phase==='reply-save-error'?'回复未能保存到聊天记录':entry.phase==='error'?'需要重试':entry.phase==='review'?'请检查记录后再记账':seconds>=8?'响应较慢，可长按消息重新发送':'正在生成回复') ,pending&&v.jsx('span',{'aria-hidden':true,children:` · ${seconds}s`})]}),
    open&&v.jsx('div',{className:'fiscus-message-menu-backdrop',onPointerDown:event=>{event.stopPropagation();if(event.target===event.currentTarget)setOpen(false);},children:v.jsxs('div',{className:'fiscus-message-menu',role:'menu','aria-label':t('消息操作'),ref:menu,children:[v.jsx('p',{children:t('消息操作')}),v.jsx('button',{type:'button',role:'menuitem',onClick:resend,children:t('重新发送消息')}),v.jsx('p',{className:'fiscus-message-menu-hint',children:t('替换此前的回复，不重复执行已完成的记账操作')}),v.jsx('button',{type:'button',role:'menuitem',onClick:()=>setOpen(false),children:t('关闭')})]})})
  ]});
}

function FiscusUseLedgerSync(scope, enabled, onChange) {
  const callback = T.useRef(onChange);
  callback.current = onChange;
  T.useEffect(() => {
    if (!scope || !enabled) return;
    let disposed = false, socket, heartbeat, retry, pollTimer, polling;
    let attempts = 0, version, opened = false, refreshTimer, pendingChange;
    const connection = reconnecting => window.dispatchEvent(new CustomEvent('fiscus:ledger-connection', {
      detail: { scope, reconnecting }
    }));
    const notify = event => {
      if (!pendingChange || event.type === 'role-changed') pendingChange = event;
      else if (pendingChange.type !== 'role-changed') pendingChange = { type: 'sync-batch' };
      if (!refreshTimer) refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        const change = pendingChange;
        pendingChange = undefined;
        if (!disposed) callback.current(change);
      }, 250);
    };
    const stopPolling = () => {
      clearTimeout(pollTimer);
      polling?.abort();
      pollTimer = polling = undefined;
    };
    const poll = async () => {
      if (disposed || document.hidden || socket?.readyState === WebSocket.OPEN) return;
      const controller = new AbortController();
      polling = controller;
      try {
        const response = await fetch('/api/sync-version?scope=' + encodeURIComponent(scope), {
          credentials: 'same-origin', signal: controller.signal
        });
        const result = response.ok && await response.json();
        if (!controller.signal.aborted && result?.success && result.version !== version?.version) {
          const chatOnly = version && version.expenseVersion === result.expenseVersion &&
            version.auditVersion === result.auditVersion && version.chatVersion !== result.chatVersion;
          version = result;
          notify({ type: chatOnly ? 'sync-chat' : 'sync-poll' });
        }
      } catch {
        // Reconnect and poll independently after transient failures.
      } finally {
        if (polling === controller) {
          polling = undefined;
          if (!disposed && !document.hidden) pollTimer = setTimeout(poll, 30000);
        }
      }
    };
    const startPolling = () => {
      if (!pollTimer && !polling && !document.hidden) void poll();
    };
    const reconnect = () => {
      clearInterval(heartbeat);
      heartbeat = undefined;
      if (disposed) return;
      if (opened) connection(true);
      if (document.hidden) return;
      startPolling();
      retry = setTimeout(connect, Math.min(3000 * 2 ** attempts++, 60000));
    };
    function connect() {
      retry = undefined;
      if (disposed || document.hidden) return;
      const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
      try {
        socket = new WebSocket(scheme + '//' + location.host + '/api/sync-ws?scope=' + encodeURIComponent(scope));
      } catch {
        reconnect();
        return;
      }
      socket.onopen = () => {
        if (disposed) return;
        stopPolling();
        connection(false);
        if (opened || attempts) notify({ type: 'sync-reconnect' });
        opened = true;
        attempts = 0;
        heartbeat = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send('ping');
        }, 25000);
      };
      socket.onmessage = ({ data }) => {
        if (disposed || data === 'pong') return;
        try {
          const event = JSON.parse(data);
          if (event.kind === 'fiscus-change') notify(event);
        } catch {
          // Ignore malformed frames.
        }
      };
      socket.onerror = () => socket.close();
      socket.onclose = reconnect;
    }
    const visibility = () => {
      if (document.hidden) stopPolling();
      else if (!retry && (!socket || socket.readyState === WebSocket.CLOSED)) connect();
    };
    document.addEventListener('visibilitychange', visibility);
    connect();
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', visibility);
      stopPolling();
      clearTimeout(retry);
      clearTimeout(refreshTimer);
      clearInterval(heartbeat);
      socket?.close();
    };
  }, [scope, enabled]);
}

function FiscusChatConnectionStatus() {
  const account = Jo();
  const scope = Yi?.scopeId || account?.scopeId;
  const [snapshot, setSnapshot] = T.useState(FiscusLedger.snapshot);
  const [online, setOnline] = T.useState(() => navigator.onLine);
  const [syncing, setSyncing] = T.useState(false);
  const [reconnecting, setReconnecting] = T.useState(false);
  T.useEffect(() => FiscusLedger.subscribe(setSnapshot), []);
  T.useEffect(() => {
    const connection = () => setOnline(navigator.onLine);
    setReconnecting(false);
    const sync = event => setSyncing(event.detail === true);
    const socket = event => { if (event.detail.scope === scope) setReconnecting(event.detail.reconnecting); };
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    window.addEventListener('fiscus:sync-state', sync);
    window.addEventListener('fiscus:ledger-connection', socket);
    return () => {
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
      window.removeEventListener('fiscus:sync-state', sync);
      window.removeEventListener('fiscus:ledger-connection', socket);
    };
  }, [scope]);
  const pending = snapshot.entries.filter(entry => FiscusLedger.owns(entry, account, scope));
  if (online && !pending.length && !reconnecting) return null;
  const translate = window.FiscusUI.translate;
  const state = !online ? '离线' : reconnecting ? '正在重连' : syncing ? '正在同步' : '已保存到此设备';
  const failed = online && pending.some(entry => entry.syncState === 'failed');
  return v.jsxs('div', { className: 'fiscus-composer-status', children: [
    v.jsx('span', { role: 'status', children: [translate(state), pending.length ? ` · ${pending.length} ${translate('条待同步')}` : ''] }),
    failed && v.jsx('button', { type: 'button', onClick: () => window.dispatchEvent(new Event('fiscus:retry-failed')), children: translate('重试同步') }),
  ] });
}

function FiscusReplyEntries({ entries }) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const t = window.FiscusUI.translate;
  return v.jsx('ul', { className: 'fiscus-reply-entries', children: entries.map((entry, index) =>
    v.jsxs('li', { children: [
      v.jsx('span', { 'data-fiscus-user-content': 'field', children: entry.merchant }),
      v.jsx('span', { children: `¥${Number(entry.amount).toFixed(2)} · ${t(entry.saved ? '已入账' : '未确认入账')}` }),
    ] }, index)) });
}
