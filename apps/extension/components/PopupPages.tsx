import { SettingsNavigation } from '@shadow-mind/ui';
import { useEffect, useRef, useState } from 'react';
import {
  answerPreferencesKey, answerPreferencesSchema, defaultAnswerPreferences,
  defaultIntelligenceSettings, defaultAppearance, personalProviderSchema,
  popupHistoryListSchema, popupHistoryDetailSchema, popupHistorySettingsSchema,
  maxKnowledgeInstructions,
} from '@shadow-mind/shared';
import type { AnswerPreferences, PersonalProvider, AiProvider, SpeechProviderId } from '@shadow-mind/shared';
import { SessionIcon, SessionShare } from './SessionReady';
import type { SessionInvitation } from './SessionReady';
import type { SessionPermission } from './SessionOptions';
import { SingleAnswerReader } from './RecentAnswers';
import { popupHistory } from '../lib/history';
import { readPersonalProvider, savePersonalProvider, testPersonalProvider, removePersonalProvider } from '../lib/personal-provider';
import { useExtensionTheme } from '../lib/theme';
import { commands } from '../lib/commands';

export type PopupPage = 'settings' | 'ai' | 'behavior' | 'appearance' | 'privacy' | 'share' | 'history' | 'shortcuts' | 'instructions';
type Page = PopupPage | 'record';
const labels: Record<Page, string> = {
  settings: 'Settings', ai: 'AI Configuration', behavior: 'AI Behavior', appearance: 'Appearance',
  privacy: 'Privacy & Permissions', share: 'Share session', history: 'Session history',
  shortcuts: 'Keyboard shortcuts', instructions: 'Session instructions', record: 'Session details',
};
const providers = { groq: 'GroqCloud', openai: 'OpenAI', gemini: 'Google Gemini', claude: 'Anthropic Claude' } as const;
type Props = {
  initialPage: PopupPage; onClose: () => void; active: boolean; paused: boolean; captureActive: boolean; busy: boolean;
  permissions: SessionPermission[]; revokeAll: () => Promise<boolean>;
  invitation?: SessionInvitation | undefined; instructions: string;
  onInstructions: (text: string) => void; saveInstructions: (text: string) => Promise<boolean>;
  onSupport: () => void; onAbout: () => void;
};

function ProviderPage({ active }: { active: boolean }) {
  const [saved, setSaved] = useState<PersonalProvider>();
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [speech, setSpeech] = useState<SpeechProviderId | ''>('');
  const [speechKey, setSpeechKey] = useState('');
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void readPersonalProvider().then((value) => {
      if (!current) return;
      setSaved(value);
      if (value) {
        setProvider(value.primary); setModel(value.model ?? ''); setSpeech(value.speech ?? '');
      }
      setReady(true);
    }).catch(() => { if (current) { setFailed(true); setNotice('Could not read local provider configuration.'); } });
    return () => { current = false; };
  }, [attempt]);
  async function perform(action: 'test' | 'save' | 'remove') {
    setPending(true); setNotice(''); setFailed(false);
    try {
      if (action === 'remove') {
        await removePersonalProvider(); setSaved(undefined); setKey(''); setSpeechKey('');
        setNotice('Local provider removed. New sessions use server defaults.');
      } else {
        const value = personalProviderSchema.parse({
          primary: provider, key: key || (saved?.primary === provider ? saved.key : ''),
          ...(model.trim() && { model: model.trim() }),
          ...(provider === 'claude' && { speech: speech || null }),
          ...(provider === 'claude' && speech && { speechKey: speechKey || (saved?.speech === speech ? saved.speechKey : '') }),
        });
        if (action === 'test') {
          await testPersonalProvider(value);
          setNotice('Connection verified.');
        } else {
          await testPersonalProvider(value);
          await savePersonalProvider(value);
          setSaved(value); setKey(''); setSpeechKey('');
          setNotice('Configuration saved. Applies to new sessions.');
        }
      }
    } catch {
      setFailed(true); setNotice('Could not complete the action. Check credentials, model and backend connection.');
    } finally { setPending(false); }
  }
  if (!ready) return <div role="status">{notice || 'Loading configuration…'}{failed && <button type="button" onClick={() => { setFailed(false); setNotice(''); setAttempt(n => n+1); }}>Retry</button>}</div>;
  return <div className="nested-section">
    <h2>AI provider</h2>
    <div className="nested-grid">
      {(Object.keys(providers) as AiProvider[]).map((id) => <button key={id} type="button" aria-pressed={id === provider} disabled={pending} onClick={() => { setProvider(id); setModel(id === saved?.primary ? saved.model ?? '' : ''); setKey(''); setNotice(''); }}>{providers[id]}</button>)}
    </div>
    <label className="nested-field">API key
      <input type="password" autoComplete="off" spellCheck={false} maxLength={4096} disabled={pending} value={key} onChange={(event) => setKey(event.target.value)} placeholder={saved?.primary === provider ? 'Saved locally · enter to replace' : 'Enter API key'} />
    </label>
    <label className="nested-field">Model ID<input value={model} maxLength={128} disabled={pending} onChange={(event) => setModel(event.target.value)} placeholder="Provider default" /></label>
    {provider === 'claude' && <>
      <label className="nested-field">Speech recognition provider<select value={speech} disabled={pending} onChange={(event) => { setSpeech(event.target.value as SpeechProviderId | ''); setSpeechKey(''); }}><option value="">Disabled</option>{(['groq', 'openai', 'gemini'] as const).map(id => <option key={id} value={id}>{providers[id]}</option>)}</select></label>
      {speech && <label className="nested-field">Speech API key<input type="password" autoComplete="off" maxLength={4096} value={speechKey} disabled={pending} onChange={event => setSpeechKey(event.target.value)} placeholder={saved?.speech === speech ? 'Saved locally' : 'Enter speech API key'} /></label>}
    </>}
    <p className="nested-notice">Keys are stored in trusted extension storage and sent only to the configured secure or loopback backend for verification and your own new session. {active ? 'Current session keeps its existing provider.' : 'No shared server settings are changed.'}</p>
    <div className="nested-grid"><button type="button" disabled={pending} onClick={() => void perform('test')}>Test connection</button><button type="button" className="primary" disabled={pending} onClick={() => void perform('save')}>Save</button></div>
    {saved && <button type="button" className="quiet nested-danger" disabled={pending} onClick={() => { if (window.confirm('Remove this local configuration for future sessions?')) void perform('remove'); }}>Remove local configuration</button>}
    <p className="nested-notice" role={failed ? 'alert' : 'status'}>{pending ? 'Checking provider…' : notice || (saved ? providers[saved.primary] + ' configured locally' : 'Using server default until configured')}</p>
  </div>;
}

function BehaviorPage() {
  const [value, setValue] = useState<AnswerPreferences>(defaultAnswerPreferences);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void chrome.storage.local.get(answerPreferencesKey).then(stored => {
      if (current) { setValue(answerPreferencesSchema.parse(stored[answerPreferencesKey] ?? defaultAnswerPreferences)); setReady(true); }
    }).catch(() => { if (current) setNotice('Could not load preferences.'); });
    return () => { current = false; };
  }, [attempt]);
  async function save(patch: Partial<AnswerPreferences>) {
    setPending(true); setNotice('Saving…');
    try {
      const stored = await chrome.storage.local.get(answerPreferencesKey);
      const baseline = answerPreferencesSchema.parse(stored[answerPreferencesKey] ?? defaultAnswerPreferences);
      const next = answerPreferencesSchema.parse({ ...baseline, ...patch });
      await chrome.storage.local.set({ [answerPreferencesKey]: next });
      setValue(next); setNotice('Preferences saved.');
    } catch { setNotice('Could not save preferences.'); }
    finally { setPending(false); }
  }
  const intelligence = value.intelligence ?? defaultIntelligenceSettings;
  if (!ready) return <div role="status">{notice || 'Loading preferences…'}{notice && <button type="button" onClick={() => { setNotice(''); setAttempt(n=>n+1); }}>Retry</button>}</div>;
  return <>
    <section className="nested-section"><h2>Response preferences</h2>
      <label className="nested-row">Answer length<select disabled={pending} value={value.length} onChange={e=>void save({length:e.target.value as AnswerPreferences['length']})}>{['concise','balanced','detailed'].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
      <label className="nested-row">Answer language<select disabled={pending} value={value.language} onChange={e=>void save({language:e.target.value})}>{Array.from(new Set(['','English','Bengali',value.language])).map(v=><option key={v} value={v}>{v || 'Automatic'}</option>)}</select></label>
      <label className="nested-row">Response tone<select disabled={pending} value={value.tone} onChange={e=>void save({tone:e.target.value as AnswerPreferences['tone']})}>{['professional','conversational','technical','simple'].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
    </section>
    <section className="nested-section"><h2>Question detection</h2>
      <label className="nested-row">Sensitivity<select disabled={pending} value={intelligence.sensitivity} onChange={e=>void save({intelligence:{...intelligence,sensitivity:e.target.value as typeof intelligence.sensitivity}})}>{['conservative','balanced','responsive'].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
      <label><input type="checkbox" disabled={pending} checked={intelligence.suppressDuplicates} onChange={e=>void save({intelligence:{...intelligence,suppressDuplicates:e.target.checked}})} /> Filter duplicate questions</label>
      <label><input type="checkbox" disabled={pending} checked={intelligence.useContext} onChange={e=>void save({intelligence:{...intelligence,useContext:e.target.checked}})} /> Use relevant session context</label>
      <div className="nested-row"><small role="status">{notice || 'Changes save automatically'}</small><button type="button" className="quiet" disabled={pending} onClick={()=>void save({length:defaultAnswerPreferences.length,tone:defaultAnswerPreferences.tone,language:defaultAnswerPreferences.language,intelligence:{...intelligence,sensitivity:defaultIntelligenceSettings.sensitivity,suppressDuplicates:true,useContext:true}})}>Restore defaults</button></div>
    </section>
  </>;
}

function AppearancePage() {
  const { appearance, appearanceReady, appearanceLoadFailed, selectAppearance, retryAppearance } = useExtensionTheme();
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  async function save(patch: Parameters<typeof selectAppearance>[0], reset = false) {
    setPending(true);
    try { await selectAppearance(patch, reset); setNotice('Preferences saved.'); }
    catch { setNotice('Could not save appearance.'); }
    finally { setPending(false); }
  }
  if (!appearanceReady) return <div role="status">{appearanceLoadFailed ? 'Could not load appearance.' : 'Loading appearance…'}{appearanceLoadFailed && <button onClick={retryAppearance}>Retry</button>}</div>;
  return <>
    <section className="nested-section"><h2>Answer font size</h2><div className="nested-grid">{(['small','medium','large'] as const).map(size => <button key={size} type="button" disabled={pending} aria-pressed={appearance.answerSize===size} onClick={()=>void save({answerSize:size})}>{size}</button>)}</div><div className="nested-confirm" style={{fontSize:'var(--answer-size)'}}>An API allows applications to communicate.</div></section>
    <section className="nested-section"><h2>Overlay appearance</h2>
      <label className="nested-row">Default size<select disabled={pending} value={appearance.overlaySize} onChange={e=>void save({overlaySize:e.target.value as typeof appearance.overlaySize},true)}>{(['compact','medium','large'] as const).map(v=><option key={v}>{v}</option>)}</select></label>
      <label className="nested-field">Background opacity · {appearance.overlayOpacity ?? 85}%<input type="range" min={75} max={100} step={5} disabled={pending} value={appearance.overlayOpacity ?? 85} onChange={e=>void save({overlayOpacity:Number(e.target.value)})}/></label>
      <div className="nested-row"><small role="status">{notice || 'Changes save automatically'}</small><button type="button" className="quiet" disabled={pending} onClick={()=>void save({answerSize:defaultAppearance.answerSize,overlaySize:defaultAppearance.overlaySize,overlayOpacity:defaultAppearance.overlayOpacity ?? 85},true)}>Restore defaults</button></div>
    </section>
  </>;
}

function ShortcutsPage() {
  const [bindings,setBindings]=useState<Record<string,string>>();
  const [error,setError]=useState(false);
  const [expanded,setExpanded]=useState(false);
  useEffect(()=>{
    let current=true;
    const read=()=>void chrome.commands.getAll().then(rows=>{if(current){setBindings(Object.fromEntries(rows.flatMap(({name,shortcut})=>name?[[name,shortcut??'']]:[])));setError(false);}}).catch(()=>{if(current)setError(true);});
    read(); window.addEventListener('focus',read);
    return ()=>{current=false;window.removeEventListener('focus',read);};
  },[]);
  const essential=['assistant-toggle','audio-toggle','video-toggle','capture-and-answer'];
  return <div className="nested-shortcuts">
    {Object.entries(commands).filter(([id])=>expanded||essential.includes(id)).map(([id,command])=><div className="nested-row" key={id}><span>{command.name}</span><kbd>{error?'Unavailable':bindings===undefined?'Loading…':Object.hasOwn(bindings,id)?bindings[id]||'Unassigned':'Unknown'}</kbd></div>)}
    <button type="button" className="quiet" onClick={()=>setExpanded(!expanded)}>{expanded?'Show less':'More shortcuts'}</button>
    <button type="button" onClick={()=>void chrome.tabs.create({url:'chrome://extensions/shortcuts'}).catch(()=>setError(true))}>Manage shortcuts</button>
    {error && <small role="alert">Browser shortcut access unavailable. Open chrome://extensions/shortcuts.</small>}
  </div>;
}

function HistoryPage({ onRecord }: { onRecord: (id: string) => void }) {
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const [result,setResult]=useState<ReturnType<typeof popupHistoryListSchema.parse>>();
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let current=true; setResult(undefined);setError('');
    const timer=setTimeout(()=>void popupHistory({type:'list',query,page}).then(value=>{if(current)setResult(popupHistoryListSchema.parse(value));}).catch(()=>{if(current)setError('Could not load saved sessions.');}),200);
    return ()=>{current=false;clearTimeout(timer);};
  },[query,page,attempt]);
  return <>
    <input aria-label="Search saved sessions" placeholder="Search saved sessions…" maxLength={160} value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/>
    {error?<div role="alert">{error}<button onClick={()=>setAttempt(n=>n+1)}>Retry</button></div>:!result?<p role="status">Loading sessions…</p>:result.rows.length?result.rows.map(row=><button type="button" key={row.id} className="nested-link" onClick={()=>onRecord(row.id)}><SessionIcon name="history"/><span><strong>{row.title}</strong><br/><small>{new Date(row.startedAt).toLocaleDateString()} · {row.answers} answers</small></span><SessionIcon name="chevron"/></button>):<p className="nested-notice">{query?'No matching sessions.':'No saved sessions. Enable saved history in Privacy & Permissions.'}</p>}
    {result&&(page>0||result.more)&&<div className="nested-row"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button><small>Page {page+1}</small><button disabled={!result.more} onClick={()=>setPage(page+1)}>Next</button></div>}
  </>;
}

function RecordPage({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const [record,setRecord]=useState<ReturnType<typeof popupHistoryDetailSchema.parse>>();
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{let current=true;void popupHistory({type:'detail',id}).then(value=>{if(current)setRecord(popupHistoryDetailSchema.parse(value));}).catch(()=>{if(current)setError('Could not load this session.');});return()=>{current=false;};},[id,attempt]);
  async function remove(){setPending(true);try{await popupHistory({type:'delete',id});onDeleted();}catch{setError('Could not delete session.');}finally{setPending(false);setConfirm(false);}}
  return <>
    {error&&<p role="alert">{error}</p>}
    {!record ? <div role="status">{error?<button onClick={()=>{setError('');setAttempt(n=>n+1);}}>Retry</button>:'Loading answers…'}</div>:<>
      <h2>{record.title}</h2><small>{new Date(record.startedAt).toLocaleDateString()}</small>
      <SingleAnswerReader live={{armed:false,revision:0,notice:null,cards:record.cards}} disabled audioBlocked />
      {confirm?<div className="nested-confirm"><strong>Delete this saved session?</strong><div className="nested-grid"><button disabled={pending} onClick={()=>setConfirm(false)}>Cancel</button><button className="danger" disabled={pending} onClick={()=>void remove()}>Delete</button></div></div>:<button className="danger" onClick={()=>setConfirm(true)}>Delete session</button>}
    </>}
  </>;
}

function PrivacyPage({permissions,busy,revokeAll}: Pick<Props,'permissions'|'busy'|'revokeAll'>) {
  const [settings,setSettings]=useState<ReturnType<typeof popupHistorySettingsSchema.parse>>();
  const [notice,setNotice]=useState('');
  const [pending,setPending]=useState(false);
  const [confirm,setConfirm]=useState<'clear'|'revoke'|'retention'>();
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{let current=true;void popupHistory({type:'settings'}).then(value=>{if(current)setSettings(popupHistorySettingsSchema.parse(value));}).catch(()=>{if(current)setNotice('Could not load saved data settings.');});return()=>{current=false;};},[attempt]);
  async function change(action:()=>Promise<unknown>, success:string){setPending(true);setNotice('');try{await action();setNotice(success);}catch{setNotice('Could not complete the action.');}finally{setPending(false);setConfirm(undefined);}}
  const retention=(days:number)=>change(async()=>setSettings(popupHistorySettingsSchema.parse(await popupHistory({type:'retention',days}))), 'Retention saved.');
  return <>
    <section className="nested-section"><h2>Input permissions</h2>
      {permissions.map(permission=><div key={permission.id} className="nested-row"><div><strong>{permission.label}</strong><br/><small>{permission.status}</small></div><button disabled={busy||pending||!permission.granted} onClick={()=>void change(async()=>{if(!await permission.revoke())throw Error();},'Permission revoked.')}>Revoke</button></div>)}
      <button className="danger" disabled={pending||busy||!permissions.some(p=>p.granted)} onClick={()=>setConfirm('revoke')}>Revoke all permissions</button>
    </section>
    <section className="nested-section"><h2>Saved data</h2>
      {settings?<><label className="nested-row">Save session history<select disabled={pending} value={settings.days} onChange={e=>{const days=Number(e.target.value);if(days===0)setConfirm('retention');else void retention(days);}}>{[[0,'Off'],[7,'7 days'],[30,'30 days'],[90,'90 days'],[-1,'Until deleted']].map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label><small>Saved answers only. History is off by default; retention applies to future sessions.</small><button className="danger" disabled={pending||!settings.count} onClick={()=>setConfirm('clear')}>Clear saved history ({settings.count})</button></>:<button onClick={()=>setAttempt(n=>n+1)}>Retry loading saved data</button>}
      {confirm&&<div className="nested-confirm"><strong>{confirm==='clear'?'Clear previous saved sessions?':confirm==='retention'?'Turn off retention and remove retained history?':'Revoke all input permissions?'}</strong><div className="nested-grid"><button disabled={pending} onClick={()=>setConfirm(undefined)}>Cancel</button><button className="danger" disabled={pending} onClick={()=>{if(confirm==='retention')void retention(0);else if(confirm==='clear')void change(async()=>{await popupHistory({type:'clear'});setSettings(popupHistorySettingsSchema.parse(await popupHistory({type:'settings'})));},'Saved history cleared.');else void change(async()=>{if(!await revokeAll())throw Error();},'Permissions revoked.');}}>Confirm</button></div></div>}
      <p role="status" className="nested-notice">{notice}</p>
    </section>
  </>;
}

export function PopupPages(props: Props) {
  const [stack,setStack]=useState<Page[]>([props.initialPage]);
  const [record,setRecord]=useState('');
  const [notice,setNotice]=useState('');
  const header=useRef<HTMLHeadingElement>(null);
  const page=stack[stack.length-1]!;
  const go=(next:Page)=>{setNotice('');setStack(old=>[...old,next]);};
  const back=()=>{setNotice('');if(stack.length===1)props.onClose();else setStack(old=>old.slice(0,-1));};
  useEffect(()=>{header.current?.focus({preventScroll:true});},[page]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        props.onClose();
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [props.onClose]);
  return <main className="popup connected-popup b04-popup nested-popup" aria-label={labels[page]}>
    <header className="nested-header"><button className="icon" type="button" aria-label="Back" onClick={back}><SessionIcon name="back"/></button><h1 ref={header} tabIndex={-1}>{labels[page]}</h1><button type="button" className="icon" aria-label="Return to workspace" onClick={props.onClose}><SessionIcon name="close"/></button></header>
    <div className="nested-body">
      {page==='settings'&&<SettingsNavigation onSelect={go}/>}
      {page==='ai'&&<><ProviderPage active={props.active}/><section className="nested-section"><h2>Server &amp; support</h2><button type="button" onClick={props.onSupport}>Troubleshooting</button><button type="button" onClick={props.onAbout}>About &amp; Help</button></section></>}
      {page==='behavior'&&<BehaviorPage/>}
      {page==='appearance'&&<AppearancePage/>}
      {page==='privacy'&&<PrivacyPage permissions={props.permissions} busy={props.busy} revokeAll={props.revokeAll}/>}
      {page==='share'&&<>{!props.active&&<p role="status">Create a session to get an invitation link.</p>}<SessionShare inlineLink invitation={props.invitation} heading="Invite link"/></>}
      {page==='history'&&<HistoryPage onRecord={id=>{setRecord(id);go('record');}}/>}
      {page==='record'&&<RecordPage id={record} onDeleted={back}/>}
      {page==='shortcuts'&&<ShortcutsPage/>}
      {page==='instructions'&&<><label className="nested-field">Instructions for this session<textarea rows={5} maxLength={maxKnowledgeInstructions} value={props.instructions} onChange={e=>props.onInstructions(e.target.value)}/></label><button type="button" className="primary" disabled={!props.active||props.busy||props.paused} onClick={()=>void props.saveInstructions(props.instructions).then(ok=>{if(ok)props.onClose();else setNotice('Could not apply instructions.');})}>Apply instructions</button>{notice&&<p role="alert">{notice}</p>}</>}
    </div>
    <footer className="nested-footer"><span data-connected={props.active} data-paused={props.paused}>{props.active?props.paused?'Session paused':props.captureActive?'Capture active':'Session connected':'No active session'}</span><button type="button" className="quiet" onClick={props.onClose}>Workspace</button></footer>
  </main>;
}
