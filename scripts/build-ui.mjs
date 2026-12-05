import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const recovered = new URL('../frontend/recovered/', import.meta.url);
const refinements = new URL('../frontend/refinements/', import.meta.url);
const translations = Object.fromEntries((await readFile(new URL('translations.txt', refinements), 'utf8')).trim().split('\n').map(line => {
  const separator = line.indexOf('|');
  if (separator < 1) throw new Error('Invalid translation entry');
  return [line.slice(0, separator), line.slice(separator + 1)];
}));
const css = await readFile(new URL('ui.css', refinements), 'utf8');
const statsTabs = await readFile(new URL('stats-tabs.js', refinements), 'utf8');
const actionMenu = await readFile(new URL('action-menu.js', refinements), 'utf8');
const entryTools = await readFile(new URL('entry-tools.js', refinements), 'utf8');
const chatFlow = await readFile(new URL('chat-flow.js', refinements), 'utf8');
const bridge = (await readFile(new URL('ui.js', refinements), 'utf8')).replace('__FISCUS_TRANSLATIONS__', JSON.stringify(translations));
const provenance = JSON.parse(await readFile(new URL('provenance.json', recovered), 'utf8'));
for (const [name, expected] of Object.entries(provenance.sha256)) {
  const actual = createHash('sha256').update(await readFile(new URL(name, recovered))).digest('hex');
  if (actual !== expected) throw new Error('Recovered baseline changed: ' + name);
}
const files = await readdir(new URL('assets/', recovered));
const sources = Object.fromEntries(await Promise.all(files.map(async name => [name, await readFile(new URL('assets/' + name, recovered), 'utf8')])));
const version = createHash('sha256').update(JSON.stringify(sources) + css + bridge + statsTabs + actionMenu + entryTools + chatFlow + await readFile(new URL(import.meta.url))).digest('hex').slice(0, 12);
const base = '/ui/' + version;

function patchJavaScript(name, source) {
  if (name.startsWith('StatsSection-')) {
    const draft = ',[H,ae]=l.useState({name:"",amount:"",dayOfMonth:"1"})';
    const add = source.indexOf('const ut=async()=>');
    const remove = source.indexOf('ht=async a=>', add);
    if (!source.includes(draft) || add < 0 || remove < 0) throw new Error('Subscription form no longer matches the reviewed baseline');
    source = (source.slice(0, add) + 'const ' + source.slice(remove)).replace(draft, '') + '\n' + statsTabs;
  }
  if (name.startsWith('index-')) source += '\n' + actionMenu + '\n' + entryTools + '\n' + chatFlow;
  const parsed = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const edits = [];
  function insert(position, content) { edits.push({ start: position, end: position, content }); }
  function replace(node, content) { edits.push({ start: node.getStart(parsed), end: node.end, content }); }
  const userFields = new Set(['content', 'merchant', 'description', 'displayName', 'username', 'by', 'name']);
  function hasUserField(node) {
    if (ts.isCallExpression(node) && /\.(?:jsx|jsxs)$/.test(node.expression.getText(parsed))) return false;
    if (ts.isPropertyAccessExpression(node) && userFields.has(node.name.text)) return true;
    return ts.forEachChild(node, hasUserField) || false;
  }
  const tagged = new Set();
  const skipped = new Set();
  function tag(object, kind = "field") {
    if (!tagged.has(object.pos)) { tagged.add(object.pos); insert(object.getStart(parsed) + 1, '"data-fiscus-user-content":' + JSON.stringify(kind) + ','); }
  }
  function visit(node) {
    if (skipped.has(node.pos)) return;
    let component = node;
    while (component && !ts.isFunctionDeclaration(component)) component = component.parent;
    const componentName = component?.name?.text;
    if (name.startsWith('index-') && componentName === 'By' && ts.isVariableDeclaration(node)) {
      const binding = node.name.getText(parsed);
      const stored = { '[m,y]': 'category', '[h,g]': 'member', '[x,S]': 'query' }[binding];
      if (stored && node.initializer?.getText(parsed).startsWith('T.useState(')) { replace(node.initializer, `T.useState(()=>FiscusLedger.loadFilters(c).${stored})`); return; }
      if (binding === 'Q') { replace(node.initializer, 'T.useMemo(()=>{const query=x.trim().toLowerCase();return [...n].sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))||b.createdAt-a.createdAt).filter(entry=>(fiscusMonth==="all"||entry.date?.slice(0,7)===fiscusMonth)&&(m==="all"||entry.category===m)&&(h==="all"||entry.byId===h||(!entry.byId&&entry.by===h))&&(!query||`${entry.date||""} ${entry.merchant||""} ${entry.description||""} ${entry.category} ${f(entry.category)} ${entry.amount}`.toLowerCase().includes(query)))},[n,m,h,x,f,fiscusMonth])'); return; }
      if (binding === 'q') { replace(node.initializer, 'fiscusMonth!=="all"||m!=="all"||h!=="all"||x.trim()!==""'); return; }
      if (binding === '[R,U]') { replace(node.initializer,'T.useState(()=>FiscusActivityPosition(FiscusActivityKey(c,fiscusMonth,m,h,x)).limit)'); return; }
      if (binding === 'St') { replace(node.initializer,'T.useMemo(()=>{const groups=[];let current;for(const entry of Q){const key=entry.date||"未知";if(current?.key!==key){current={key,label:window.FiscusUI.formatRecordDate(key),items:[],income:0,expense:0};groups.push(current);}current.items.push(entry);current[entry.type==="income"?"income":"expense"]+=entry.amount;}return groups;},[Q])');return;}
      if (binding === 'rt') { replace(node.initializer.body, '{setFiscusMonth("all");y("all");g("all");S("")}'); return; }
    }
    if (name.startsWith('index-') && componentName === 'By' && ts.isCallExpression(node) && node.expression.getText(parsed) === 'T.useEffect' && node.arguments[0]?.getText(parsed).includes('U(C)') && node.arguments[1]?.getText(parsed) === '[m,h,x]') {
      replace(node.arguments[0], '()=>{U(FiscusActivityPosition(FiscusActivityKey(c,fiscusMonth,m,h,x)).limit)}');
      replace(node.arguments[1], '[c,m,h,x,fiscusMonth]');
    }
    if (name.startsWith('index-') && componentName === 'By' && ts.isPropertyAssignment(node) && node.name.getText(parsed) === 'className') {
      const value = node.initializer.getText(parsed);
      if (value === '"flex-1 overflow-y-auto px-4 pb-6"') {
        insert(node.getStart(parsed), 'ref:fiscusActivityScroll.scroll,onScroll:fiscusActivityScroll.save,');
        replace(node.initializer, '"fiscus-activity-scroll flex-1 overflow-y-auto px-4 pb-6"');
      }
      if (value.includes('sticky top-0 bg-background/95')) replace(node.initializer, value.replace('"flex ', '"fiscus-activity-date flex '));
    }
    if(name.startsWith('index-') && componentName==='XM' && ts.isCallExpression(node) && node.expression.getText(parsed)==='i' && ['Bt.chat?.messages??[]','$.chat.messages'].includes(node.arguments[0]?.getText(parsed))) {const snapshot=node.arguments[0].getText(parsed).startsWith('Bt')?'Bt':'$';replace(node.arguments[0],`current=>FiscusMergeMessages(${node.arguments[0].getText(parsed)},current,${snapshot}.family?.scopeId||${snapshot}.account.scopeId,${snapshot}.account.username)`);return;}

    if (name.startsWith('index-') && ts.isFunctionDeclaration(node) && node.name?.text === 'VM') {
      replace(node.body, '{FiscusUseLedgerSync(n,i,l)}');
      return;
    }
    if (name.startsWith('index-') && componentName === 'XM' && ts.isCallExpression(node) && node.expression.getText(parsed) === 'VM') {
      replace(node.arguments[2], 'event=>{if(event.type==="chat-reply-saved"||event.type==="sync-chat"){Mn(dt);return;}if(event.by===h?.username)return;const expenseId=event.payload?.expenseId;if(expenseId&&["expense-added","expense-updated","expense-deleted"].includes(event.type)){const scope=dt,username=h?.username;ot("/expenses/"+encodeURIComponent(scope)+"?id="+encodeURIComponent(expenseId)).then(result=>{if(fiscusContext.current?.scopeId!==scope||fiscusContext.current?.username!==username)return;if(!result.success)return mt();o(items=>FiscusLedger.mergeExpenses([...items.filter(item=>item.id!==expenseId),...(result.expense?[result.expense]:[])],scope,username));Mn(scope)}).catch(()=>{if(fiscusContext.current?.scopeId===scope&&fiscusContext.current?.username===username)mt()});return;}mt();if(event.type==="role-changed")Kt.getMyRole().then(result=>q(result.success?result.role:null)).catch(()=>{})}');
      return;
    }
    if (name.startsWith('index-') && componentName === 'XM' && ts.isCallExpression(node) && node.expression.getText(parsed) === 'o') {
      if (node.arguments[0]?.getText(parsed) === '$.expenses') { insert(node.getStart(parsed), 'fiscusLedgerReady.current=$.family?.scopeId||$.account.scopeId,'); replace(node.arguments[0], 'FiscusLedger.mergeExpenses($.expenses,$.family?.scopeId||$.account.scopeId,$.account.username)'); }
      if (node.arguments[0]?.getText(parsed) === 'Bt.expenses??[]') { insert(node.getStart(parsed), 'fiscusLedgerReady.current=Bt.family?.scopeId||Bt.account.scopeId,'); replace(node.arguments[0], 'FiscusLedger.mergeExpenses(Bt.expenses??[],Bt.family?.scopeId||Bt.account.scopeId,Bt.account.username)'); }
    }
    if (name.startsWith('index-') && componentName === 'XM' && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'I' && node.initializer?.getText(parsed).includes('Kt.deleteExpense')) {
      replace(node.initializer.body, '{if(!dt||Ht)return;const scopeId=dt,username=h?.username,expense=l.find(entry=>entry.id===tt);if(!expense)return;try{await FiscusLedger.saveMutation("delete",scopeId,tt,undefined,expense);if(fiscusContext.current?.scopeId===scopeId&&fiscusContext.current?.username===username)o(entries=>entries.filter(entry=>entry.id!==tt));setFiscusUndo(items=>[...items.filter(item=>item.expiresAt>Date.now()),{id:tt,expense,scopeId,username,token:crypto.randomUUID(),status:"ready",expiresAt:Date.now()+10000}])}catch{f("删除失败，正在恢复列表","error");if(fiscusContext.current?.scopeId===scopeId&&fiscusContext.current?.username===username)te(scopeId)}}'); return;
    }
    if (name.startsWith('index-') && componentName === 'XM' && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'ft' && ts.isArrowFunction(node.initializer)) {
      replace(node.initializer.body, '{if(!dt||Ht)return;const scopeId=dt,username=h?.username,expense=l.find(entry=>entry.id===tt);try{await FiscusLedger.saveMutation("edit",scopeId,tt,nt,expense);if(fiscusContext.current?.scopeId===scopeId&&fiscusContext.current?.username===username)o(entries=>FiscusLedger.mergeExpenses(entries,scopeId,username));f("修改已存于此设备，将在后台同步","success")}catch{f("未能保存，请保留表单并重试","error");throw new Error(window.FiscusUI.translate("未能保存，请保留表单并重试"))}}'); return;
    }
    if (name.startsWith('index-') && componentName === 'XM' && ts.isStringLiteral(node) && node.text === '已保存修改') { replace(node, JSON.stringify('修改已存于此设备，将在后台同步')); return; }
    if (name.startsWith('index-') && componentName === 'XM' && ts.isVariableDeclaration(node) && node.name.getText(parsed)==='Mn' && ts.isArrowFunction(node.initializer)) {replace(node.initializer.body,'{const username=h?.username;try{const result=await Kt.getChatHistory(tt,{limit:gt});if(result.success&&fiscusContext.current?.scopeId===tt&&fiscusContext.current?.username===username){i(current=>FiscusMergeMessages(result.messages,current,tt,username));Te.current=result.messages.length?result.messages[0].timestamp:null;Jt(!!result.hasMore)}}catch{}}');return;}
    if (name.startsWith('index-') && componentName === 'XM' && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'te' && ts.isArrowFunction(node.initializer)) {
      replace(node.initializer.body, '{const username=h?.username;try{const result=await Kt.getExpenses(tt);if(result.success&&fiscusContext.current?.scopeId===tt&&fiscusContext.current?.username===username){fiscusLedgerReady.current=tt;o(FiscusLedger.mergeExpenses(result.expenses,tt,username))}}catch{}}'); return;
    }
    if (name.startsWith('index-') && componentName === 'J2' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === 'v.Fragment' && node.arguments[1]?.getText(parsed).includes('absolute right-0 top-11 w-52 bg-card border rounded-xl shadow-lg z-50 overflow-hidden py-1')) {
      replace(node, 'v.jsx(FiscusAccountMenu,{account:n,familyCode:l,role:k,onClose:()=>g(false),onEditProfile:i,onOpenFamily:o,onRefresh:c,onLogout:U})');
      return;
    }
    if (name.startsWith('index-') && ts.isMethodDeclaration(node) && node.name.getText(parsed) === 'getBootstrap') {
      replace(node.body, '{return FiscusGetBootstrap()}');
      return;
    }
    if (name.startsWith('index-') && ts.isMethodDeclaration(node) && node.name.getText(parsed) === 'getMonthlyStats') {
      insert(node.parameters[1].end, ',member="all"');
      replace(node.body, '{return ot("/stats/monthly?"+new URLSearchParams({scope:n,month:i,member}),{retries:1})}');
      insert(node.end, ',hasPendingLedger(scope,username){return FiscusLedger.snapshot.entries.some(entry=>entry.scopeId===scope&&entry.username===username)}');
      return;
    }
    if (name.startsWith('index-') && ts.isMethodDeclaration(node) && node.name.getText(parsed) === 'getExpenses') {
      insert(node.parameters[0].end, ',filter');
      replace(node.body, '{return ot("/expenses/"+encodeURIComponent(n)+(filter?"?"+new URLSearchParams(filter):""),{retries:1})}');
      return;
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isPropertyAssignment(node)
        && node.name.getText(parsed) === 'initial' && node.initializer.getText(parsed) === '"hidden"'
        && node.parent.getText(parsed).includes('staggerChildren')) {
      replace(node.initializer, 'false');
      return;
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isCallExpression(node)
        && node.arguments[0]?.getText(parsed) === '"div"' && ts.isObjectLiteralExpression(node.arguments[1])) {
      const props = node.arguments[1].properties;
      const className = props.find(prop => prop.name?.getText(parsed) === 'className')?.initializer?.getText(parsed);
      const children = props.find(prop => prop.name?.getText(parsed) === 'children')?.initializer;
      if (className === '"flex items-center justify-between mb-4 gap-2"' && ts.isArrayLiteralExpression(children)) {
        insert(node.getStart(parsed), 'e.jsxs("div",{className:"fiscus-insight-toolbar",children:[');
        replace(children.elements[0], 'null');
        skipped.add(children.elements[0].pos);
      }
      if (className === '"flex items-center gap-2 bg-card border rounded-xl px-3 py-2.5 mb-4"') insert(node.end, ']})');
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isCallExpression(node)
        && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
      const props = node.arguments[1].properties;
      const style = props.find(prop => prop.name?.getText(parsed) === 'className');
      const children = props.find(prop => prop.name?.getText(parsed) === 'children');
      if (style && children?.initializer?.getText(parsed).startsWith('[e.jsx(le,{label:"支出",value:L.expense')) {
        replace(style.initializer, '"fiscus-insight-totals grid gap-2 md:gap-3"');
      }
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'L') {
      insert(node.getStart(parsed), 'historical=useHistoricalMonth(t,r,u,p==="month"&&r<ve(new Date),n),categoryExpenses=useMonthlyCategory(t,r,u,C,_,!!historical),');
      replace(node.initializer, 'l.useMemo(()=>historical||(p==="week"&&w?Be(_,w.from,w.to):we(_,r)),[historical,_,r,p,w])');
      return;
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isPropertyAssignment(node)
        && node.name.getText(parsed) === 'expenses' && node.initializer.getText(parsed) === '_'
        && node.parent.getText(parsed).includes('category:C,onClose:')) {
      replace(node.initializer, 'categoryExpenses');
      return;
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isCallExpression(node)
        && node.arguments[1]?.getText(parsed).startsWith('{className:"flex gap-1.5 items-center pt-2 border-t border-border/40",children:[')
        && node.arguments[1].getText(parsed).includes('placeholder:"订阅名称（如房租）"')) {
      replace(node, 'e.jsx(FiscusSubscriptionForm,{scopeId:t,onCreated:item=>mt(items=>[...items.filter(sub=>sub.id!==item.id),item].sort((a,b)=>a.dayOfMonth-b.dayOfMonth))},t)');
      return;
    }
    if (name.startsWith('StatsSection-') && componentName === 'hs' && ts.isCallExpression(node)
        && node.arguments[0]?.getText(parsed) === 'Me') {
      const children = node.arguments[1].properties.find(property => property.name?.getText(parsed) === 'children').initializer;
      // Keep the conditional render, but unmount the native modal as soon as it closes.
      edits.push({ start: node.getStart(parsed), end: children.getStart(parsed), content: '' });
      edits.push({ start: children.end, end: node.end, content: '' });
    }
    if (name.startsWith('StatsSection-') && componentName === 'hs' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === '$.div'
        && node.arguments[1]?.getText(parsed).includes('className:"fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm"')) {
      replace(node.arguments[0], 'FiscusCategoryOverlay');
    }
    if (name.startsWith('StatsSection-') && componentName === 'hs' && ts.isPropertyAssignment(node)
        && node.initializer.getText(parsed) === '"text-sm font-semibold text-foreground leading-tight truncate"') {
      insert(node.getStart(parsed), 'id:"fiscus-category-title",');
    }
    if (name.startsWith('StatsSection-') && componentName === 'hs' && ts.isStringLiteral(node)) {
      const categoryClasses = {
        'relative z-10 w-full max-w-md bg-card border rounded-2xl shadow-2xl overflow-hidden max-h-[75dvh] flex flex-col': 'fiscus-category-dialog',
        'overflow-y-auto flex-1': 'fiscus-category-list',
      };
      if (Object.hasOwn(categoryClasses, node.text)) {
        replace(node, JSON.stringify(categoryClasses[node.text] + ' ' + node.text));
        return;
      }
    }
    if (name.startsWith('StatsSection-') && componentName === 'hs' && ts.isCallExpression(node)
        && node.getText(parsed) === 'u.map(i=>e.jsx(Mt,{expense:i,member:C(i)},i.id))') {
      replace(node, 'e.jsx(FiscusCategoryProjects,{expenses:u,memberFor:C})');
      return;
    }
    if (name.startsWith('StatsSection-') && componentName === 'xs' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === '"span"' && node.arguments[1]?.getText(parsed).includes('children:[Number(p),"月"]')) { replace(node, 'null'); return; }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === '"p"' && node.arguments[1]?.getText(parsed).includes('children:"按月或按周查看收支与分类占比"')) { replace(node, 'null'); return; }
    // Keep the corner avatar badge, but remove the duplicate emoji beside the author.
    if (name.startsWith('index-') && componentName === 'W2' && ts.isArrayLiteralExpression(node)
        && node.elements.some(item => item.getText(parsed).startsWith('n.expense&&!z&&'))) {
      insert(node.end - 1, ',v.jsx(FiscusReplyEntries,{entries:n.entryResults}),n.pendingDraft&&n.byId===Yi?.username&&n.scopeId===Yi?.scopeId&&v.jsx("button",{type:"button",className:"mt-2 min-h-10 text-xs text-primary",onClick:()=>window.dispatchEvent(new CustomEvent("fiscus:cancel-draft",{detail:n})),children:"取消待记账"})');
    }
    if (name.startsWith('index-') && componentName === 'W2' && ts.isBinaryExpression(node) && node.getText(parsed) === 'm&&v.jsx("span",{children:m.emoji})') { replace(node, 'null'); return; }
    if (name.startsWith('index-') && ts.isMethodDeclaration(node) && node.name.getText(parsed) === 'updateExpense') { replace(node.body, '{return FiscusLedger.saveMutation("edit",n,i,l)}'); return; }
    if (name.startsWith('index-') && ts.isMethodDeclaration(node) && node.name.getText(parsed) === 'restoreFromRecycleBin') { replace(node.body, '{const previous=[...FiscusLedger.snapshot.entries,...FiscusLedger.snapshot.receipts].reverse().find(entry=>entry.expenseId===i&&entry.scopeId===n&&entry.username===Jo()?.username);return FiscusLedger.saveMutation("restore",n,i,undefined,previous?.expense)}'); return; }
    if (name.startsWith('index-') && componentName === 'ky' && ts.isPropertyAssignment(node) && node.name.getText(parsed) === 'disabled') {
      if (node.initializer.getText(parsed) === 'o') replace(node.initializer, 'false');
      if (node.initializer.getText(parsed) === '!h.trim()||o') { replace(node.initializer, '!h.trim()'); return; }
    }
    if (name.startsWith('index-') && componentName === 'ky' && ts.isBinaryExpression(node) && node.getText(parsed) === '!h.trim()||o') { replace(node, '!h.trim()'); return; }
    if (name.startsWith('index-') && componentName === 'By' && ts.isTemplateExpression(node) && node.getText(parsed).startsWith('`${et.merchant') && node.getText(parsed).includes('et.amount')) insert(node.getStart(parsed) + 1, '${et.date||""} ');
    if (name.startsWith('index-') && componentName === 'ky' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === '"p"' && node.arguments[1]?.getText(parsed).includes('随口一提，即刻入账')) insert(node.getStart(parsed), 'l.length===0&&');
    if (name.startsWith('index-') && componentName === 'J2' && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'X') {
      const children = node.initializer.arguments[1].properties.find(p => p.name.getText(parsed) === 'children').initializer;
      replace(children.elements[0], 'v.jsx(FiscusSyncStatus,{online:f,pending:d,account:n,scopeId:y})');
      replace(children.elements[1], 'null');
      skipped.add(children.elements[0].pos); skipped.add(children.elements[1].pos);
    }
    if (name.startsWith('index-') && componentName === 'J2' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === '"button"' && node.arguments[1]?.getText(parsed).includes('onClick:o,') && node.arguments[1]?.getText(parsed).includes('title:"家庭共享"')) {
      replace(node, 'null'); return;
    }
    if (name.startsWith('index-') && ts.isMethodDeclaration(node) && node.name.getText(parsed) === 'deleteExpense') {
      replace(node.body, '{return FiscusLedger.saveMutation("delete",n,i)}');
      return;
    }
    if (name.startsWith('index-') && componentName === 'ky' && ts.isCallExpression(node) && node.expression.getText(parsed) === 'T.useEffect' && node.getText(parsed).includes('J!==W.last&&k()')) {
      replace(node, node.getText(parsed).replace('T.useEffect(', 'T.useLayoutEffect(').replace('J!==W.last&&k()', 'J!==W.last&&(!W.last?(R.current&&(R.current.scrollTop=R.current.scrollHeight)):((fiscusFollow.current||l[l.length-1]?.role==="user")&&k()))'));
      return;
    }
    if (name.startsWith('index-') && componentName === 'ky' && ts.isCallExpression(node)
        && node.arguments[0]?.getText(parsed) === 'Ko' && node.arguments[1]?.getText(parsed).includes('onClick:i,')
        && node.arguments[1]?.getText(parsed).includes('children:v.jsx(l2,')) { replace(node, 'null'); return; }
    if (name.startsWith('index-') && componentName === 'ky' && ts.isConditionalExpression(node) && node.getText(parsed) === 'Z?"smooth":"auto"') {
      replace(node, 'Z&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches?"smooth":"auto"');
      return;
    }
    if (name.startsWith('index-') && componentName === 'Ly' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === '"select"') {
      insert(node.end, ',v.jsx("span",{className:"fiscus-filter-label","data-fiscus-user-content":n==="all"?undefined:"field",children:n==="all"?(o?`${o} ${l}`:l):f?`${f.emoji?f.emoji+" ":""}${f.label}`:n})');
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isCallExpression(node) && node.arguments[0]?.getText(parsed) === '"select"' && node.arguments[1]?.getText(parsed).includes('按成员筛选统计')) {
      insert(node.end, ',e.jsx("span",{className:"fiscus-filter-label","data-fiscus-user-content":u==="all"?undefined:"field",children:u==="all"?"👥 全部成员":`${xe(u)} ${Z(u)}`})');
    }
    if (name.startsWith('StatsSection-') && componentName === 'Zt' && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'M' && node.initializer?.getText(parsed) === 'g.ratio*360') replace(node.initializer, 'Math.min(g.ratio*360,359.999)');
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isCallExpression(node) && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
      if (node.arguments[0].getText(parsed) === 'is') { replace(node, 'null'); return; }
      if (node.arguments[0].getText(parsed) === '$.div') {
        const children = node.arguments[1].properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'children');
        if (children && ts.isArrayLiteralExpression(children.initializer) && children.initializer.elements[0]?.getText(parsed).includes('分类消费占比')) {
          replace(node.arguments[0], 'FiscusBreakdown');
          insert(node.arguments[1].getStart(parsed) + 1, 'sources:_e.list,total:_e.total,');
        }
      }
    }
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isTemplateExpression(node) && node.getText(parsed).startsWith('`w-full flex items-center gap-2 rounded-lg px-2 py-1.5')) insert(node.getStart(parsed) + 1, 'fiscus-category-row ');
    // Keep complete merchant names in the statistics lists as well as labels.
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isCallExpression(node) && node.expression.getText(parsed).endsWith('.trim().slice') && node.arguments[0]?.getText(parsed) === '0' && node.arguments[1]?.getText(parsed) === '10') { replace(node, node.expression.expression.getText(parsed)); return; }
    if (ts.isCallExpression(node) && node.arguments[0] && node.arguments[1] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === 'span' && ts.isObjectLiteralExpression(node.arguments[1])) {
      const heading = node.arguments[1].properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'children');
      if (heading && ts.isStringLiteral(heading.initializer) && ['编辑资料', '家庭共享设置', '编辑交易记录'].includes(heading.initializer.text)) replace(node.arguments[0], '"h2"');
      if (heading && name.startsWith('FamilySettings-') && ts.isArrayLiteralExpression(heading.initializer) && heading.initializer.elements.some(e => ts.isStringLiteral(e) && e.text === '家庭共享')) replace(node.arguments[0], '"h2"');
    }
    if (ts.isObjectLiteralExpression(node)) {
      if (name.startsWith('index-') && componentName === 'XM' && ts.isCallExpression(node.parent) && node.parent.arguments[0]?.getText(parsed) === 'By') insert(node.getStart(parsed) + 1, 'key:dt+":"+h.username,');
      if (name.startsWith('StatsSection-') && componentName === 'xs') {
        const classes = node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'className');
        if (classes?.initializer.getText(parsed).startsWith('`flex-1 flex flex-col items-center gap-1')) insert(node.getStart(parsed) + 1, '"aria-label":window.FiscusUI.formatTrendPeriod(c.key),"aria-pressed":c.key===o,');
      }
      if (name.startsWith('index-') && componentName === 'ky' && node.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'ref' && p.initializer.getText(parsed) === 'R')) {
        insert(node.getStart(parsed) + 1, 'onScroll:()=>{const scroll=R.current;const away=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight>100;fiscusFollow.current=!away;setFiscusAway(away)},');
      }
      if (name.startsWith('index-') && componentName === 'rw') {
        const classes = node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'className');
        const children = node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'children');
        if (classes?.initializer?.getText(parsed) === '"text-xs text-muted-foreground"' && children?.initializer.getText(parsed).includes('new Date(n.date)')) {
          replace(classes.initializer, '"fiscus-entry-meta text-xs text-muted-foreground"');
          replace(children.initializer, '[v.jsxs("span",{children:[g?`${g.name} · `:"",h(n.category)]})]');
          tag(node);
          return;
        }
      }
      if (name.startsWith('StatsSection-') && componentName === 'fs') {
        const classes = node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'className');
        if (classes?.initializer?.getText(parsed) === '"relative"' && node.getText(parsed).includes('按成员筛选统计')) replace(classes.initializer, '"fiscus-stats-filter fiscus-filter relative"');
      }
      const children = node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed).replace(/["']/g, '') === 'children');
      if (children && hasUserField(children.initializer) && ts.isCallExpression(node.parent) && ts.isStringLiteral(node.parent.arguments[0]) && node.parent.arguments[0].text !== 'svg') tag(node);
    }
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      if (name.startsWith('StatsSection-') && node.name.text === 'xs') {
        const returned = node.body.statements.find(s => ts.isReturnStatement(s));
        const object = returned.expression.arguments[1];
        const children = object.properties.find(p => p.name.getText(parsed) === 'children').initializer;
        if (!ts.isArrayLiteralExpression(children) || children.elements.length !== 2) throw new Error('Trend chart no longer matches the reviewed baseline');
        insert(object.getStart(parsed) + 1, 'className:"fiscus-trend-chart",');
        insert(children.elements[0].end, ',e.jsx("div",{className:"fiscus-trend-axis",children:n.map(c=>e.jsxs("button",{type:"button",onClick:()=>r(c.key),"aria-label":window.FiscusUI.formatTrendPeriod(c.key),"aria-pressed":c.key===o,className:c.key===o?"is-selected":c.key===t?"is-current":"",children:[e.jsx("span",{children:window.FiscusUI.formatTrendMonth(c.key)}),e.jsx("span",{children:c===n[0]||c.key.endsWith("-01")?c.key.slice(0,4):"\\u00a0"})]},c.key))})');
      }
      if (name.startsWith('index-') && node.name.text === 'Fw') {
        replace(node.body, '{try{const raw=localStorage.getItem(av);if(!raw)return null;const snapshot=JSON.parse(raw);return [2,3].includes(snapshot.version)&&snapshot.account?.username&&Array.isArray(snapshot.expenses)&&Array.isArray(snapshot.chat?.messages)?snapshot:null}catch{return null}}');
        return;
      }
      if (name.startsWith('index-') && node.name.text === 'Pw') {
        replace(node.body, '{return Boolean(n&&n.account.username===i&&(!l||n.account.scopeId===l))}');
        return;
      }
      if (name.startsWith('index-') && node.name.text === '$w') {
        replace(node.body, '{FiscusSaveBootstrap(n)}');
        return;
      }
      if (name.startsWith('StatsSection-') && node.name.text === 'fs') {
        const returned = node.body.statements.find(s => ts.isReturnStatement(s));
        const childrenOf = object => object.properties.find(p => p.name.getText(parsed) === 'children').initializer;
        const outer = childrenOf(returned.expression.arguments[1]);
        const sections = childrenOf(childrenOf(outer.elements[0].arguments[1]).elements[2].whenTrue.arguments[1]);
        if (sections.elements.length !== 12) throw new Error('Insight tools no longer match the reviewed baseline');
        insert(sections.elements[5].getStart(parsed), 'p==="month"&&e.jsxs("details",{className:"fiscus-insight-tools",children:[e.jsx("summary",{children:"管理工具"}),e.jsxs("div",{className:"fiscus-insight-tools-content",children:[');
        insert(sections.elements[11].end, ']})]})');
      }
      if (name.startsWith('StatsSection-') && node.name.text === 'rs') {
        replace(node.body, '{return n}');
        return;
      }
      if (name.startsWith('index-') && node.name.text === 'sw') {
        const returned = node.body.statements.find(statement => ts.isReturnStatement(statement));
        const children = returned.expression.arguments[1].properties.find(property => property.name?.getText(parsed) === 'children').initializer;
        insert(children.end - 1, ',v.jsxs("div",{className:"fiscus-summary-daily",children:[v.jsxs("div",{children:[v.jsxs("svg",{viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:2,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":true,children:[v.jsx("rect",{width:18,height:18,x:3,y:4,rx:2}),v.jsx("path",{d:"M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"})]}),v.jsx("p",{children:window.FiscusUI.translate("日均支出")})]}),v.jsxs("p",{className:"fiscus-summary-amount",children:["¥",(c/Math.max(1,new Date().getDate())).toFixed(2)]})]})');
      }
      if (name.startsWith('index-') && node.name.text === 'By') {
        insert(node.body.getStart(parsed) + 1, 'const [fiscusMonth,setFiscusMonth]=T.useState(()=>FiscusLedger.loadFilters(c).month);');
        insert(node.body.statements[0].end, 'T.useEffect(()=>FiscusLedger.saveFilters(c,{category:m,member:h,query:x,month:fiscusMonth}),[c,m,h,x,fiscusMonth]);');
        const returned = node.body.statements.find(s => ts.isReturnStatement(s));
        insert(returned.getStart(parsed), 'const fiscusActivityScroll=FiscusUseActivityScroll(FiscusActivityKey(c,fiscusMonth,m,h,x),R,Q.length);');
        const childrenOf = object => object.properties.find(p => p.name.getText(parsed) === 'children').initializer;
        const controls = childrenOf(childrenOf(childrenOf(returned.expression.arguments[1]).elements[1].arguments[1]).elements[0].arguments[1]);
        if (controls.elements.length !== 4) throw new Error('Activity actions no longer match the reviewed baseline');
        insert(controls.elements[1].getStart(parsed), 'v.jsxs(FiscusActionMenu,{children:[');
        insert(controls.elements[3].end, ']})');
        const sections = childrenOf(childrenOf(returned.expression.arguments[1]).elements[1].arguments[1]);
        const toolbar = childrenOf(returned.expression.arguments[1]).elements[1].arguments[1];
        const toolbarClass = toolbar.properties.find(property => property.name?.getText(parsed) === 'className');
        replace(toolbarClass.initializer, '"fiscus-activity-toolbar px-4 pb-2 space-y-2"');
        insert(sections.elements[0].getStart(parsed), 'v.jsxs("details",{className:"fiscus-activity-filters",children:[v.jsx("summary",{children:["🔍 ",window.FiscusUI.translate("筛选与搜索")]}),v.jsxs("div",{className:"fiscus-activity-filter-content",children:[');
        insert(sections.elements[1].end, ',' + sections.elements[5].getText(parsed) + ',v.jsx(FiscusActivityMonthSelector,{expenses:n,scopeId:c,month:fiscusMonth,onMonthChange:setFiscusMonth})]})]}),');
        replace(sections.elements[5], 'null');
        skipped.add(sections.elements[5].pos);
        insert(sections.end - 1, ',v.jsx(FiscusActivityTools,{expenses:n,scopeId:c,month:fiscusMonth,onMonthChange:setFiscusMonth,canWrite:!!i,onSaved:expense=>{setFiscusMonth(expense.date.slice(0,7));y("all");g("all");S("")}})');
      }
      if (name.startsWith('index-') && node.name.text === 'LM') insert(node.body.end-1,';window.dispatchEvent(new Event("fiscus:chat-context-changed"))');
      if (name.startsWith('index-') && node.name.text === 'I2') {replace(node.body,'{return {shown:n,done:true}}');return;}
      if (name.startsWith('index-') && node.name.text === 'W2') {
        const returned=node.body.statements.find(statement=>ts.isReturnStatement(statement));
        insert(returned.expression.getStart(parsed),'v.jsx(FiscusMessageActions,{message:n,children:');insert(returned.expression.end,'})');
      }
      if (name.startsWith('index-') && node.name.text === 'ot') {
        const handler=node.body.getText(parsed);
        if(!handler.includes('const y=new AbortController,h=setTimeout(()=>y.abort(),l);'))throw new Error('API cancellation target changed');
        replace(node.body,handler.replace('const y=new AbortController,h=setTimeout(()=>y.abort(),l);','const y=new AbortController(),abort=()=>y.abort(),h=setTimeout(abort,l);if(c.signal?.aborted)y.abort();else c.signal?.addEventListener("abort",abort,{once:true});').replace('clearTimeout(h)','clearTimeout(h),c.signal?.removeEventListener("abort",abort)').replace('throw new Error(y.error||`请求失败（${f.status}）`)','throw Object.assign(new Error(y.error||y.message||`请求失败（${f.status}）`),{status:f.status,body:y})'));return;
      }
      if (name.startsWith('index-') && node.name.text === 'ky') {
        insert(node.body.getStart(parsed) + 1, 'const fiscusFollow=T.useRef(true),[fiscusAway,setFiscusAway]=T.useState(false);');
        const returned = node.body.statements.find(s => ts.isReturnStatement(s));
        const children = returned.expression.arguments[1].properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'children').initializer;
        if (!ts.isArrayLiteralExpression(children) || children.elements.length !== 3) throw new Error('Chat layout no longer matches the reviewed baseline');
        replace(children.elements[0], 'null');
        skipped.add(children.elements[0].pos);
        const composer = children.elements[2].arguments[1].properties.find(property => property.name.getText(parsed) === 'children');
        insert(composer.initializer.getStart(parsed),'[v.jsx(FiscusChatConnectionStatus,{}),');
        insert(composer.initializer.end,']');
        insert(children.elements[2].getStart(parsed), 'fiscusAway&&v.jsx("div",{className:"fiscus-chat-jump",children:v.jsx("button",{type:"button",onClick:()=>{fiscusFollow.current=true;setFiscusAway(false);k()},children:window.FiscusUI.translate("回到最新消息")})}),');
      }
      if (name.startsWith('index-') && node.name.text === 'rw') {
        const returned = node.body.statements.find(s => ts.isReturnStatement(s));
        const object = returned.expression.arguments[1];
        const children = object.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'children').initializer;
        if (!ts.isArrayLiteralExpression(children) || children.elements.length !== 4) throw new Error('Activity row no longer matches the reviewed baseline');
        const icon = children.elements[0];
        const badge = 'g&&v.jsx("span"';
        if (!icon.getText(parsed).includes(badge)) throw new Error('Record icon no longer matches the reviewed baseline');
        insert(node.parameters[0].name.end - 1, ',iconOnly,projectMembers');
        insert(returned.getStart(parsed), 'const entryIcon=' + icon.getText(parsed).replace(badge,
          'projectMembers?.length?v.jsx(FiscusProjectAvatars,{members:projectMembers}):' + badge) + ';if(iconOnly)return entryIcon;');
        replace(icon, 'entryIcon');
        skipped.add(icon.pos);
        insert(children.elements[0].getStart(parsed), 'v.jsxs("div",{className:"fiscus-entry-details",children:[');
        insert(children.elements[1].end, ']})');
        const total = children.elements[2].arguments[1];
        const amount = total.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(parsed) === 'children').initializer;
        const actions = children.elements[3];
        let deleteButton;
        const findDelete = current => {
          if (ts.isCallExpression(current) && current.arguments[0]?.getText(parsed) === '"button"' && current.arguments[1]?.getText(parsed).includes('"aria-label":"删除该记录"')) deleteButton = current;
          ts.forEachChild(current, findDelete);
        };
        findDelete(actions);
        if (!deleteButton) throw new Error('Record delete action no longer matches the reviewed baseline');
        replace(children.elements[2], amount.getText(parsed).replace('`text-sm font-semibold tabular-nums', '`fiscus-entry-amount text-sm font-semibold tabular-nums'));
        skipped.add(children.elements[2].pos);
        const originalActions = actions.getText(parsed);
        const deleteStart = deleteButton.getStart(parsed) - actions.getStart(parsed), deleteEnd = deleteButton.end - actions.getStart(parsed);
        const actionSource = (originalActions.slice(0, deleteStart) + 'v.jsx(FiscusActionMenu,{label:"记录操作",compact:true,children:' + deleteButton.getText(parsed) + '})' + originalActions.slice(deleteEnd))
          .replace('className:"flex-shrink-0 -mr-1 flex items-center gap-0.5"', 'className:c?"fiscus-entry-confirmation":"flex-shrink-0 -mr-1 flex items-center gap-0.5"')
          .replace('children:"确认删除？"', 'children:window.FiscusUI.translate("确认删除？")');
        if (!actionSource.includes('fiscus-entry-confirmation')) throw new Error('Delete confirmation no longer matches the reviewed baseline');
        replace(actions, 'v.jsxs("div",{className:"fiscus-entry-tools",children:[v.jsx("time",{className:"fiscus-entry-date text-xs text-muted-foreground",dateTime:n.date,children:window.FiscusUI.formatRecordDate(n.date)}),'+actionSource+']})');
        skipped.add(actions.pos);
      }
      // Keep the original IndexedDB schema and entries; never evict pending work.
      if (name.startsWith('index-') && node.name.text === 'kM') {
        replace(node.body, '{const i=await gd();await new Promise((resolve,reject)=>{const tx=i.transaction(An,"readwrite");tx.objectStore(An).put(n);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)});window.dispatchEvent(new Event("fiscus:queue-changed"))}');
        return;
      }
      if (name.startsWith('index-') && node.name.text === 'n0') {
        const body = node.body.getText(parsed).replace('clientMutationId:crypto.randomUUID()', 'clientMutationId:i?.idempotencyKey||crypto.randomUUID(),chatMessage:i?.chatMessage').replace('return kM(l),l', 'return kM(l).then(()=>l)');
        replace(node.body, body);
        return;
      }
      if (name.startsWith('index-') && node.name.text === 'HM') {
        replace(node.body, '{if(window.__fiscusSyncFlight)return window.__fiscusSyncFlight;const active=Yi;const run=(async()=>{let flushed=0,failed=0,skipped=0;const blocked=new Set();if(!jf())return{flushed,failed,skipped};for(const entry of await FiscusLedger.readQueue()){if(Yi?.scopeId!==active?.scopeId||Yi?.username!==active?.username)break;if(!active?.scopeId||!active?.username||(entry.username&&entry.username!==active.username)||(entry.scopeId&&entry.scopeId!==active.scopeId)){skipped++;continue}const recordKey=entry.kind==="mutation"?entry.expenseId:null;if(recordKey&&blocked.has(recordKey))continue;if(entry.syncState==="failed"||entry.nextAttemptAt>Date.now()){if(recordKey)blocked.add(recordKey);continue}try{await kM({...entry,syncState:"syncing",lastAttemptAt:Date.now()});const result=entry.kind==="mutation"?await FiscusLedger.sendMutation(entry):entry.kind==="manual"?await FiscusLedger.sendManual({...entry.expense,userId:active.scopeId,idempotencyKey:entry.clientMutationId}):await n({commandId:entry.clientMutationId,messageTimestamp:entry.chatMessage?.timestamp,userId:active.scopeId,input:entry.input,memberName:entry.memberName,memberId:entry.memberId,idempotencyKey:entry.clientMutationId});if((result?.success||result?.duplicate)&&(entry.kind!=="manual"||result.expense?.id)){await BM(entry.id);FiscusLedger.complete(entry,result,active);if(entry.chatMessage)window.dispatchEvent(new CustomEvent("fiscus:chat-synced",{detail:{entry,result,context:active}}));flushed++}else{await FiscusLedger.retry(entry);if(recordKey)blocked.add(recordKey);failed++}}catch{await FiscusLedger.retry(entry);if(recordKey)blocked.add(recordKey);failed++}}return{flushed,failed,skipped}})();window.__fiscusSyncFlight=run;try{return await run}finally{window.__fiscusSyncFlight=null}}');
        return;
      }
      if (name.startsWith('index-') && node.name.text === 'BM') {
        replace(node.body, '{const db=await gd();await new Promise((resolve,reject)=>{const tx=db.transaction(An,"readwrite");tx.objectStore(An).delete(n);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)});window.dispatchEvent(new Event("fiscus:queue-changed"))}');
        return;
      }
      if (name.startsWith('index-') && node.name.text === 'Z2') replace(node.body, '{return window.FiscusUI.getLanguage()}');
      if (name.startsWith('index-') && node.name.text === 'XM') {
        insert(node.body.getStart(parsed) + 1, '_f();const fiscusPendingReplies=T.useRef(0),fiscusContext=T.useRef(null),fiscusLedgerReady=T.useRef(null);const [fiscusUndo,setFiscusUndo]=T.useState([]);');
        insert(node.body.statements[0].end, 'T.useEffect(()=>{if(h&&fiscusLedgerReady.current===dt)$w({account:h,family:U,expenses:l,chat:{messages:n.filter(message=>!message.transient&&!message.id.startsWith("preview:")),hasMore:ut}})},[l,n,h,U,dt]);');
        insert(node.body.statements[0].end, 'T.useEffect(()=>{const synced=event=>{const {entry,result,context}=event.detail;if(!h?.username||context.scopeId!==dt||context.username!==h.username)return;const message=n.find(item=>item.id===entry.chatMessage.id)||entry.chatMessage,state=FiscusChatState.entries.get(FiscusChatState.key(dt,h.username,message.id));if(state&&!["error","queued"].includes(state.phase))return;if(n.some(item=>item.replyTo===message.id&&item.requestId===message.requestId&&item.id.startsWith("reply:")&&!item.transient))return;dn(message.content,message,result)};window.addEventListener("fiscus:chat-synced",synced);return()=>window.removeEventListener("fiscus:chat-synced",synced)},[dt,h?.username,n]);');
        insert(node.body.statements[0].end, 'T.useEffect(()=>{const cancel=event=>{const value=event.detail;if(value.scopeId===dt&&value.byId===h?.username&&n.findLast(item=>item.role==="user"&&item.byId===h.username)?.id===value.replyTo)dn("取消");};window.addEventListener("fiscus:cancel-draft",cancel);return()=>window.removeEventListener("fiscus:cancel-draft",cancel)},[dt,h?.username,n,Mt,Ht]);');
        insert(node.body.statements[0].end, 'T.useEffect(()=>{const resend=event=>{const value=event.detail;if(value.scopeId===dt&&value.username===h?.username)dn(value.message.content,value.message)};window.addEventListener("fiscus:resend-message",resend);return()=>window.removeEventListener("fiscus:resend-message",resend)},[dt,h?.username,n,Mt,Ht]);');
        insert(node.body.statements[0].end, 'fiscusContext.current={scopeId:dt,username:h?.username};T.useEffect(()=>{const changed=event=>{const value=event.detail;if(h?.username&&value?.scopeId===dt&&value?.username===h.username)o(items=>FiscusLedger.mergeExpenses(value.entry?.action==="delete"?items.filter(item=>item.id!==value.entry.expenseId):value.expense?[...items.filter(item=>item.id!==value.expense.id),value.expense]:items,dt,h.username))};window.addEventListener("fiscus:ledger-changed",changed);return()=>window.removeEventListener("fiscus:ledger-changed",changed)},[dt,h?.username]);const fiscusRestore=async item=>{if(Ht||item.scopeId!==dt||item.username!==h?.username)return;try{await FiscusLedger.saveMutation("restore",item.scopeId,item.id,undefined,item.expense);if(fiscusContext.current?.scopeId===item.scopeId&&fiscusContext.current?.username===item.username)o(items=>FiscusLedger.mergeExpenses([...items.filter(value=>value.id!==item.id),item.expense],dt,h.username));setFiscusUndo(items=>items.filter(value=>value.token!==item.token))}catch{f("未能保存撤销操作，请重试","error")}};');
        insert(node.body.statements[0].end, 'T.useEffect(()=>{if(!h?.username||!dt)return;let active=true;const merge=()=>FiscusLedger.refresh().then(()=>{if(active&&fiscusContext.current?.scopeId===dt&&fiscusContext.current?.username===h?.username)o(items=>FiscusLedger.mergeExpenses(items,dt,h.username))});const failed=event=>{if(event.detail.scopeId===dt&&event.detail.username===h?.username)f("同步失败3次，操作已保存在此设备，请检查网络或权限后重试","error")};window.addEventListener("fiscus:queue-changed",merge);window.addEventListener("fiscus:sync-failed",failed);merge();return()=>{active=false;window.removeEventListener("fiscus:queue-changed",merge);window.removeEventListener("fiscus:sync-failed",failed)}},[dt,h?.username]);');
        const returned = node.body.statements.find(s => ts.isReturnStatement(s));
        const root = returned.expression.whenTrue.arguments[1].properties.find(p => p.name.getText(parsed) === 'children').initializer.arguments[1];
        const children = root.properties.find(p => p.name.getText(parsed) === 'children').initializer;
        insert(children.end - 1, ',v.jsx(FiscusUndoToast,{items:fiscusUndo.filter(item=>item.scopeId===dt&&item.username===h?.username),onUndo:fiscusRestore,onDismiss:token=>setFiscusUndo(items=>items.filter(item=>item.token!==token))})');
      }
      if (name.startsWith('index-') && node.name.text === 'Q2') {
        const last = node.body.statements.find(s => ts.isReturnStatement(s));
        insert(last.getStart(parsed), 'T.useEffect(()=>window.FiscusUI.subscribeLanguage(()=>l(window.FiscusUI.getLanguage())),[]);');
      }
      if (name.startsWith('index-') && ['W2', 'rw'].includes(node.name.text)) {
        const returned = node.body.statements.find(s => ts.isReturnStatement(s));
        if (returned?.expression && ts.isCallExpression(returned.expression) && ts.isObjectLiteralExpression(returned.expression.arguments[1])) tag(returned.expression.arguments[1], "history");
      }
    }
    // A queued retry must reuse the key sent before a response was lost.
    if (name.startsWith('index-') && ts.isVariableDeclaration(node) && node.name.getText(parsed) === 'dn' && ts.isArrowFunction(node.initializer)) {
      replace(node.initializer,'async(tt,previous,completedResult)=>FiscusRunChat({account:h,scopeId:dt,canWrite:!Ht,online:Mt,messages:n,setMessages:i,setLoading:d,refresh:te,refreshOther:H,applyExpenses:records=>o(current=>FiscusLedger.mergeExpenses([...new Map([...current,...records].map(entry=>[entry.id,entry])).values()],dt,h.username)),pendingCounter:fiscusPendingReplies,contextRef:fiscusContext,onQueue:St},tt,previous,completedResult)'); return;
    }
    let owner = node.parent;
    while (owner && !(ts.isVariableDeclaration(owner) && owner.name.getText(parsed) === 'dn')) owner = owner.parent;
    if (name.startsWith('index-') && owner && ts.isCallExpression(node) && node.expression.getText(parsed) === 'd') {
      if (node.arguments[0]?.getText(parsed) === '!0') { replace(node, '(fiscusPendingReplies.current++,d(true))'); return; }
      if (node.arguments[0]?.getText(parsed) === '!1') { replace(node, '(fiscusPendingReplies.current=Math.max(0,fiscusPendingReplies.current-1),d(fiscusPendingReplies.current>0))'); return; }
    }
    if (name.startsWith('index-') && owner && ts.isCallExpression(node) && ['n0','Kt.sendVoiceCommand'].includes(node.expression.getText(parsed))) {
      const object = node.arguments[node.expression.getText(parsed) === 'n0' ? 1 : 0];
      insert(object.getStart(parsed) + 1, 'idempotencyKey:mutationId,');
      if (node.expression.getText(parsed) === 'n0') insert(node.getStart(parsed), 'await ');
    }
    if (name.startsWith('index-') && ts.isCallExpression(node) && node.expression.getText(parsed) === 'T.useEffect' && node.arguments[0]?.getText(parsed).includes('HM(Kt.sendVoiceCommand.bind(Kt))')) {
      replace(node, `T.useEffect(()=>{let stopped=false,warned=false;const sync=async()=>{zt(jf());if(stopped||!h?.username||!dt||!jf())return;window.dispatchEvent(new CustomEvent("fiscus:sync-state",{detail:true}));try{St(await qi());const result=await HM(Kt.sendVoiceCommand.bind(Kt));if(stopped)return;St(await qi());if(!warned&&result.skipped){warned=true;f(result.skipped?"待同步记录属于其他账户或账本，请切换回原账户或账本同步。":"同步暂未成功，记录已保留，将自动重试。","warning")}if(result.flushed>0){f(\`后台同步成功 \${result.flushed} 项\`,"success");mt()}}catch{/* Retain entries and retry after a transient failure. */}finally{window.dispatchEvent(new CustomEvent("fiscus:sync-state",{detail:false}))}};const changed=()=>{qi().then(count=>{if(!stopped)St(count)});};const offline=()=>zt(false);const visible=()=>{if(document.visibilityState==="visible")sync()};window.addEventListener("online",sync);window.addEventListener("offline",offline);window.addEventListener("focus",sync);window.addEventListener("fiscus:retry-sync",sync);window.addEventListener("fiscus:queue-changed",changed);document.addEventListener("visibilitychange",visible);const timer=setInterval(()=>{if(document.visibilityState==="visible")sync()},20000);sync();return()=>{stopped=true;clearInterval(timer);window.removeEventListener("online",sync);window.removeEventListener("offline",offline);window.removeEventListener("focus",sync);window.removeEventListener("fiscus:retry-sync",sync);window.removeEventListener("fiscus:queue-changed",changed);document.removeEventListener("visibilitychange",visible)}},[dt,h?.username])`);
      return;
    }
    if (ts.isCallExpression(node) && node.expression.getText(parsed) === 'localStorage.setItem' && node.arguments[0]?.getText(parsed) === 'h0') {
      replace(node, 'window.FiscusUI.setLanguage(' + node.arguments[1].getText(parsed) + ')');
    }
    if (name.startsWith('index-') && componentName === 'XM' && ts.isCallExpression(node) && node.expression.getText(parsed) === 'localStorage.removeItem' && node.arguments[0]?.getText(parsed) === '"app_bootstrap_snapshot"') {
      let owner = node.parent;
      while (owner && !ts.isFunctionDeclaration(owner)) {
        if (ts.isCallExpression(owner) && owner.expression.getText(parsed) === 'T.useEffect' && owner.getText(parsed).includes('Kt.getBootstrap()')) { replace(node, 'void 0'); break; }
        owner = owner.parent;
      }
    }
    if (ts.isStringLiteral(node)) {
      if (name.startsWith('StatsSection-') && componentName === 'xs' && node.text === 'relative h-36 pl-9') { replace(node, JSON.stringify('fiscus-trend-plot ' + node.text)); return; }
      if (name.startsWith('StatsSection-') && componentName === 'xs' && node.text === 'absolute left-11 right-0 bottom-0 top-0 flex items-end justify-between gap-1.5') { replace(node, JSON.stringify('fiscus-trend-bars ' + node.text)); return; }
      if (name.startsWith('StatsSection-') && componentName === 'fs' && node.text === '统计分析 / Statistics') { replace(node, '"财务概览"'); return; }
      if (name.startsWith('index-') && componentName === 'By' && node.text === 'flex flex-col h-full') { replace(node, '"fiscus-activity flex flex-col h-full"'); return; }
      if (name.startsWith('index-') && componentName === 'By' && node.text.startsWith('flex-1 flex items-center gap-1.5 bg-card border rounded-full')) { replace(node, JSON.stringify('fiscus-search ' + node.text)); return; }
      if (name.startsWith('index-') && componentName === 'W2' && node.text === 'relative max-w-[85%] md:max-w-[75%]') { replace(node, JSON.stringify('fiscus-message-content ' + node.text)); return; }
      if (name.startsWith('index-') && componentName === 'By' && node.text === '搜索商户、备注、金额…') { replace(node, '"搜索 / YYYY-MM"'); return; }
      if (name.startsWith('index-') && componentName === 'ky' && node.text === '输入收支，如「午饭花了30块」…') { replace(node, '"记一笔收支"'); return; }
      if (name.startsWith('index-') && componentName === 'ky' && node.text === '智能记账助手') { replace(node, '"记账助手"'); return; }
      if (name.startsWith('index-') && componentName === 'J2' && node.text === 'hidden md:flex h-14 shrink-0 bg-card border-b items-center justify-between px-6') { replace(node, JSON.stringify('fiscus-wide-header ' + node.text)); return; }
      if (name.startsWith('StatsSection-') && componentName === 'fs' && node.text === 'flex items-center gap-2 bg-card border rounded-xl px-3 py-2.5 mb-4') { replace(node, JSON.stringify('fiscus-period-control ' + node.text)); return; }
      if (name.startsWith('StatsSection-') && componentName === 'fs' && node.text === 'h-full overflow-y-auto bg-background') { replace(node, JSON.stringify('fiscus-insights ' + node.text)); return; }
      if (name.startsWith('StatsSection-') && componentName === 'fs' && node.text === 'space-y-4') { replace(node, '"fiscus-insight-sections space-y-4"'); return; }
      if (name.startsWith('StatsSection-') && componentName === 'fs' && node.text === 'text-xs text-muted-foreground tabular-nums whitespace-nowrap flex-shrink-0') { replace(node, JSON.stringify('fiscus-category-amount ' + node.text)); return; }
      if (name.startsWith('StatsSection-') && componentName === 'fs' && node.text === 'text-xs text-muted-foreground/70 tabular-nums w-12 text-right flex-shrink-0') { replace(node, JSON.stringify('fiscus-category-share ' + node.text)); return; }
      if (name.startsWith('index-') && componentName === 'rw' && node.text.startsWith('flex items-center gap-3 py-3 px-4 border-b')) { replace(node, JSON.stringify('fiscus-entry-row ' + node.text)); return; }
      if (name.startsWith('index-') && componentName === 'rw' && node.text === 'text-right flex-shrink-0') { replace(node, JSON.stringify('fiscus-entry-total ' + node.text)); return; }
      if (name.startsWith('StatsSection-') && componentName === 'fs' && node.text === 'flex items-center justify-between mb-4 gap-2') { replace(node, JSON.stringify('fiscus-stats-header ' + node.text)); return; }
      if (name.startsWith('index-') && componentName === 'Ly' && node.text === 'relative') { replace(node, '"fiscus-filter relative "+(d?"fiscus-filter-selected":"")'); return; }
      if (name.startsWith('index-') && componentName === 'sw' && node.text === 'grid grid-cols-3 lg:grid-cols-3 gap-2 md:gap-3') { replace(node, JSON.stringify('fiscus-summary ' + node.text)); return; }
      if (name.startsWith('index-') && componentName === 'sw' && node.text.includes('tabular-nums') && node.text.includes('truncate')) { replace(node, JSON.stringify('fiscus-summary-amount ' + node.text)); return; }
      const classes = {
        'h-screen h-dvh flex flex-col bg-background': 'fiscus-app h-screen h-dvh flex flex-col bg-background',
        'hidden md:flex flex-1 overflow-hidden': 'fiscus-desktop hidden md:flex flex-1 overflow-hidden',
        'md:hidden flex-1 overflow-hidden flex flex-col pt-12': 'fiscus-mobile md:hidden flex-1 overflow-hidden flex flex-col pt-12',
        'fixed top-0 left-0 right-0 z-30 h-12 bg-card/95 backdrop-blur border-b shadow-sm flex items-center justify-between pl-1.5 pr-3': 'fiscus-mobile-header fixed top-0 left-0 right-0 z-30 h-12 bg-card/95 backdrop-blur border-b shadow-sm flex items-center justify-between pl-1.5 pr-3',
        'flex flex-col h-full': 'fiscus-chat flex flex-col h-full',
        'p-4 pt-2 mx-auto w-full max-w-3xl': 'fiscus-composer p-4 pt-2 mx-auto w-full max-w-3xl',
      };
      let ancestor = node.parent;
      while (ancestor && !ts.isFunctionDeclaration(ancestor)) ancestor = ancestor.parent;
      if (classes[node.text] && (node.text !== 'flex flex-col h-full' || ancestor?.name?.text === 'ky')) replace(node, JSON.stringify(classes[node.text]));
      else if (componentName === 'ky' && node.text.startsWith('flex-1 overflow-y-auto px-4 md:px-6 py-3')) replace(node, JSON.stringify('fiscus-chat-messages ' + node.text));
      else if (node.text.startsWith('assets/')) replace(node, JSON.stringify(base.slice(1) + '/' + node.text));
      else if (node.text === 'zh-CN' && ts.isCallExpression(node.parent) && /toLocale(?:Date|Time)String$/.test(node.parent.expression.getText(parsed))) replace(node, 'window.FiscusUI.locale()');
    }
    if (name.startsWith('index-') && componentName === 'W2' && ts.isTemplateExpression(node) && node.getText(parsed).startsWith('`rounded-xl px-4 py-2.5')) insert(node.getStart(parsed) + 1, 'fiscus-message-bubble ');
    if (name.startsWith('StatsSection-') && componentName === 'fs' && ts.isTemplateExpression(node) && node.getText(parsed).startsWith('`inline-flex items-center gap-0.5 text-[10px] tabular-nums')) insert(node.getStart(parsed) + 1, 'fiscus-category-trend ');
    if (name.startsWith('index-') && componentName === 'rw' && ts.isTemplateExpression(node) && node.getText(parsed).startsWith('`text-sm font-semibold tabular-nums')) insert(node.getStart(parsed) + 1, 'fiscus-entry-amount ');
    if (name.startsWith('StatsSection-') && componentName === 'le' && ts.isTemplateExpression(node) && node.getText(parsed).startsWith('`text-base md:text-lg font-semibold truncate')) insert(node.getStart(parsed) + 1, 'fiscus-stat-amount ');
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  // Expanded by default, with a full-height, safe-area-aware header.
  if (name.startsWith('index-')) {
    const header = source.indexOf('function J2('), next = source.indexOf('function W2(', header);
    const initial = source.slice(header, next);
    const match = /\[x,S\]=T\.useState\(!1\)/.exec(initial);
    if (!match) throw new Error('Recovered header no longer matches the reviewed baseline');
    edits.push({ start: header + match.index, end: header + match.index + match[0].length, content: '[x,S]=T.useState(!0)' });
  }
  for (const edit of edits.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.content + source.slice(edit.end);
  if (name.startsWith('index-')) {
    source = source.replace(/Te.current=([^;,]+?)\.timestamp(?=[:),])/g, 'Te.current=$1')
      .replace('{before:nt,limit:gt}', '{before:nt.timestamp,beforeId:nt.id,limit:gt}')
      .replace('i?.limit!=null&&l.set("limit",String(i.limit))', 'i?.beforeId&&l.set("beforeId",i.beforeId),i?.limit!=null&&l.set("limit",String(i.limit))');
  }
  return source;
}
const assets = {};
for (const [name, source] of Object.entries(sources)) assets[base + '/assets/' + name] = { contentType: name.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8', body: name.endsWith('.js') ? patchJavaScript(name, source) : source };
assets[base + '/ui.js'] = { contentType: 'application/javascript; charset=utf-8', body: bridge };
assets[base + '/ui.css'] = { contentType: 'text/css; charset=utf-8', body: css };
assets['/manifest.webmanifest'] = { contentType: 'application/manifest+json; charset=utf-8', body: await readFile(new URL('manifest.webmanifest', recovered), 'utf8') };
let html = await readFile(new URL('index.html', recovered), 'utf8');
html = html.replace(/\/assets\//g, base + '/assets/');
html = html.replace(/\s*<script type="module" src="https:\/\/static\.cloudflareinsights\.com\/[^"]+"[^>]*><\/script>/, '');
html = html.replace('<script type="module" crossorigin', '<script src="' + base + '/ui.js"></script>\n    <script type="module" crossorigin');
html = html.replace('</head>', '<link rel="stylesheet" href="' + base + '/ui.css">\n  </head>');
html = html.replace('initial-scale=1.0, viewport-fit=cover', 'initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content');
html = html.replace('<meta name="mobile-web-app-capable"', '<meta name="apple-mobile-web-app-capable" content="yes" />\n    <meta name="mobile-web-app-capable"');
await mkdir(new URL('../worker/generated/', import.meta.url), { recursive: true });
await writeFile(new URL('../worker/generated/demo-page.ts', import.meta.url), 'export const demoHtml = ' + JSON.stringify(await readFile(new URL('../frontend/demo/index.html', import.meta.url), 'utf8')) + ';\n');
await writeFile(new URL('../worker/generated/ui-assets.ts', import.meta.url), '// Generated by scripts/build-ui.mjs from immutable recovered assets and reviewed refinements.\nexport const uiHtml = ' + JSON.stringify(html) + ';\nexport const uiAssets: Record<string, { contentType: string; body: string }> = ' + JSON.stringify(assets) + ';\n');
console.log('Built recovered frontend refinements:', version, Object.keys(assets).length, 'assets');
