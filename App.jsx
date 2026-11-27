import React, { useEffect, useMemo, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { Trophy, Plus, Camera, Mic, MessageSquare, Clock, Users, History, LogOut, Check, X, Crown, RefreshCw } from 'lucide-react'

const url = import.meta.env.VITE_SUPABASE_URL
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY
const supabase = url && anon ? createClient(url, anon) : null
const fmt = (d) => new Date(d).toLocaleString('he-IL', { dateStyle:'short', timeStyle:'short', timeZone:'Asia/Jerusalem' })
const now = () => new Date(new Date().toLocaleString('en-US', { timeZone:'Asia/Jerusalem' }))
const phaseLabel = (c) => {
  const n = now(), start = new Date(c.starts_at), close = new Date(c.submission_closes_at), vote = new Date(c.voting_closes_at)
  if (n < start) return 'בקרוב'
  if (n < close) return 'הגשות פתוחות'
  if (n < vote) return 'הצבעה פתוחה'
  return 'הסתיים'
}
const kindIcon = (t) => t === 'photo' ? <Camera size={17}/> : t === 'audio' ? <Mic size={17}/> : <MessageSquare size={17}/>

export default function App() {
  const [session, setSession] = useState(null)
  const [player, setPlayer] = useState(null)
  const [nickname, setNickname] = useState('')
  const [tab, setTab] = useState('home')
  const [challenges, setChallenges] = useState([])
  const [players, setPlayers] = useState([])
  const [submissions, setSubmissions] = useState([])
  const [myVotes, setMyVotes] = useState([])
  const [scores, setScores] = useState([])\n  const [weeklyScores, setWeeklyScores] = useState([])
  const [selected, setSelected] = useState(null)
  const [entry, setEntry] = useState('')
  const [file, setFile] = useState(null)
  const [voteIds, setVoteIds] = useState([])
  const [newChallenge, setNewChallenge] = useState({title:'', description:'', submission_type:'text'})
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [adminId, setAdminId] = useState('')

  const active = challenges.find(c => c.id === selected) || challenges.find(c => phaseLabel(c) !== 'הסתיים') || challenges[0]
  const isAdmin = !!player?.is_admin

  async function refresh() {
    if (!supabase) return
    const [c,p,s,v,sc,ws] = await Promise.all([
      supabase.from('challenges').select('*').order('starts_at',{ascending:false}).limit(100),
      supabase.from('players').select('id,nickname,created_at,is_admin').order('nickname'),
      supabase.from('submissions').select('id,challenge_id,player_id,text_content,media_url,created_at,players(nickname)').order('created_at'),
      supabase.from('votes').select('challenge_id,submission_id,voter_id'),
      supabase.from('total_scores').select('*').order('points',{ascending:false})
    ])
    if (c.data) setChallenges(c.data)
    if (p.data) setPlayers(p.data)
    if (s.data) setSubmissions(s.data)
    if (v.data) setMyVotes(v.data.filter(x => x.voter_id === session?.user?.id))
    if (sc.data) setScores(sc.data)\n    if (ws.data) setWeeklyScores(ws.data)
    const me = p.data?.find(x => x.id === session?.user?.id)
    if (me) setPlayer(me)
  }

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(async ({data}) => {
      if (data.session) setSession(data.session)
    })
    const {data:{subscription}} = supabase.auth.onAuthStateChange((_e,s) => setSession(s))
    return () => subscription.unsubscribe()
  }, [])
  useEffect(() => { if (session) refresh() }, [session])
  useEffect(() => {
    if (!supabase || !session) return
    const channel = supabase.channel('family-live')
      .on('postgres_changes',{event:'*',schema:'public',table:'submissions'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'votes'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'challenges'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'players'},refresh)
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [session])

  async function enter() {
    if (!nickname.trim() || !supabase) return
    setBusy(true); setNotice('')
    try {
      let {data:{session:s}} = await supabase.auth.getSession()
      if (!s) {
        const {data,error} = await supabase.auth.signInAnonymously()
        if (error) throw error
        s = data.session
      }
      const {data,error} = await supabase.rpc('join_family', {p_nickname:nickname.trim()})
      if (error) throw error
      setPlayer(data)
      setSession(s)
      setNotice('')
    } catch(e) { setNotice(e.message || 'לא הצלחנו להתחבר') }
    finally { setBusy(false) }
  }

  async function submitEntry() {
    if (!active) return
    setBusy(true); setNotice('')
    try {
      let media_url = null
      if (file) {
        const ext = file.name.split('.').pop()
        const path = `${session.user.id}/${active.id}/${crypto.randomUUID()}.${ext}`
        const {error:upErr} = await supabase.storage.from('family-media').upload(path,file,{upsert:false})
        if (upErr) throw upErr
        const {data} = supabase.storage.from('family-media').getPublicUrl(path)
        media_url = data.publicUrl
      }
      const {error} = await supabase.rpc('submit_entry',{p_challenge_id:active.id,p_text:entry.trim() || null,p_media_url:media_url})
      if (error) throw error
      setEntry(''); setFile(null); setNotice('ההגשה נקלטה!'); await refresh()
    } catch(e) { setNotice(e.message || 'שגיאה בשליחת ההגשה') }
    finally { setBusy(false) }
  }

  async function castVotes() {
    if (!active || voteIds.length !== 2) return
    setBusy(true); setNotice('')
    try {
      const {error} = await supabase.rpc('cast_votes',{p_challenge_id:active.id,p_submission_ids:voteIds})
      if (error) throw error
      setVoteIds([]); setNotice('ההצבעה נשמרה'); await refresh()
    } catch(e) { setNotice(e.message || 'לא הצלחנו לשמור הצבעה') }
    finally { setBusy(false) }
  }

  async function addChallenge() {
    setBusy(true); setNotice('')
    try {
      const start = new Date()
      start.setHours(6,0,0,0)
      const close = new Date(start); close.setHours(17,0,0,0)
      const vote = new Date(start); vote.setHours(20,0,0,0)
      const {error} = await supabase.rpc('admin_add_challenge',{
        p_title:newChallenge.title,p_description:newChallenge.description,p_type:newChallenge.submission_type,
        p_starts_at:start.toISOString(),p_submission_closes_at:close.toISOString(),p_voting_closes_at:vote.toISOString()
      })
      if (error) throw error
      setNewChallenge({title:'',description:'',submission_type:'text'}); setNotice('האתגר נוסף'); await refresh()
    } catch(e) { setNotice(e.message || 'שגיאה בהוספת אתגר') }
    finally { setBusy(false) }
  }

  async function deleteChallenge(id) {
    if (!window.confirm('למחוק את האתגר וכל ההגשות וההצבעות שלו?')) return
    if (!window.confirm('אישור נוסף: המחיקה בלתי הפיכה. להמשיך?')) return
    const {error} = await supabase.rpc('admin_delete_challenge',{p_challenge_id:id})
    setNotice(error?.message || 'האתגר נמחק'); refresh()
  }

  if (!supabase) return <SetupScreen />
  if (!session || !player) return <div className="login-wrap"><div className="login-card"><div className="crest">✦</div><p className="eyebrow">המשחק המשפחתי</p><h1>כולם סביב אותו שולחן</h1><p className="muted">בחרו כינוי כדי להיכנס למשחק</p><input value={nickname} onChange={e=>setNickname(e.target.value)} placeholder="הכינוי שלך" maxLength="24"/><button className="primary wide" onClick={enter} disabled={busy}>{busy?'מתחבר…':'כניסה למשחק'}</button>{notice && <p className="error">{notice}</p>}<small>הכניסה אנונימית. בחרו כינוי קבוע.</small></div></div>

  const mySubmission = submissions.find(s => s.challenge_id === active?.id && s.player_id === session.user.id)
  const currentPhase = active ? phaseLabel(active) : ''
  const challengeSubs = submissions.filter(s => s.challenge_id === active?.id)
  const votingOpen = currentPhase === 'הצבעה פתוחה'
  const showResults = currentPhase === 'הסתיים'
  const votesFor = (sid) => myVotes.some(v => v.challenge_id === active?.id && v.submission_id === sid)
  const votesCount = (sid) => myVotes.filter(v => v.submission_id === sid).length // private to current user; totals shown only after close from view below

  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">✦</span><div><b>המשחק המשפחתי</b><small>משפחה אחת · משחק אחד</small></div></div><div className="user-pill"><span className="avatar">{player.nickname.slice(0,1)}</span><span>{player.nickname}</span><button title="יציאה" className="icon-btn" onClick={async()=>{await supabase.auth.signOut();setPlayer(null)}}><LogOut size={16}/></button></div></header>
    <main>
      <section className="welcome"><div><p className="eyebrow">ברוכים הבאים לשולחן</p><h1>המשחק המשפחתי <span>✦</span></h1><p>אתגר קטן, קצת יצירתיות והרבה צחוקים.</p></div><div className="welcome-stamp"><Trophy size={28}/><b>משחקים ביחד</b></div></section>
      <nav className="tabs">
        <button className={tab==='home'?'active':''} onClick={()=>setTab('home')}><Trophy size={16}/> המשחק</button>
        <button className={tab==='scores'?'active':''} onClick={()=>setTab('scores')}><Crown size={16}/> ניקוד</button>
        <button className={tab==='history'?'active':''} onClick={()=>setTab('history')}><History size={16}/> היסטוריה</button>
        {isAdmin && <button className={tab==='admin'?'active':''} onClick={()=>setTab('admin')}><Plus size={16}/> ניהול</button>}
      </nav>
      {notice && <div className="notice" onClick={()=>setNotice('')}>{notice} <X size={15}/></div>}
      {tab==='home' && <>
        {active ? <section className="game-grid">
          <article className="panel challenge-panel">
            <div className="panel-head"><span className="eyebrow">האתגר הנוכחי</span><span className={`status ${currentPhase==='הגשות פתוחות'?'green':currentPhase==='הצבעה פתוחה'?'gold':''}`}>{currentPhase}</span></div>
            <h2>{active.title}</h2><p className="challenge-desc">{active.description}</p>
            <div className="meta-row"><span>{kindIcon(active.submission_type)} {active.submission_type==='photo'?'תמונה':active.submission_type==='audio'?'הקלטה':'טקסט'}</span><span><Clock size={16}/> הגשות עד 17:00</span></div>
            <div className="deadline"><div><small>סגירת הגשות</small><b>{fmt(active.submission_closes_at)}</b></div><div><small>סיום הצבעה</small><b>{fmt(active.voting_closes_at)}</b></div></div>
            {currentPhase==='הגשות פתוחות' && <div className="submit-box"><h3>{mySubmission?'כבר שלחת הגשה':'ההגשה שלך'}</h3>{mySubmission ? <p className="success"><Check size={17}/> ההגשה שלך נקלטה</p> : <><textarea value={entry} onChange={e=>setEntry(e.target.value)} placeholder={active.submission_type==='text'?'כתבו כאן את התשובה…':'אפשר להוסיף תיאור קצר…'} rows="3"/>{active.submission_type!=='text' && <label className="file-pick">{kindIcon(active.submission_type)} {file?file.name:'בחירת קובץ'}<input type="file" accept={active.submission_type==='photo'?'image/*':'audio/*'} onChange={e=>setFile(e.target.files?.[0]||null)}/></label>}<button className="primary" disabled={busy || (!entry.trim() && !file)} onClick={submitEntry}>{busy?'שולח…':'שליחת הגשה'}</button></>}</div>}
            {votingOpen && <div className="submit-box"><h3>הצבעה</h3><p className="muted">בחרו בדיוק שתי הגשות שאהבתם. אי אפשר להצביע לעצמכם.</p><div className="submission-list">{challengeSubs.filter(s=>s.player_id!==session.user.id).map(s=><label className="vote-option" key={s.id}><input type="checkbox" checked={voteIds.includes(s.id)} disabled={voteIds.length>=2&&!voteIds.includes(s.id) || myVotes.some(v=>v.challenge_id===active.id)} onChange={e=>setVoteIds(e.target.checked?[...voteIds,s.id]:voteIds.filter(x=>x!==s.id))}/><span><b>{s.players?.nickname || 'משתתף'}</b><small>{s.text_content || (s.media_url?'נשלח קובץ':'הגשה')}</small>{s.media_url && <a href={s.media_url} target="_blank" rel="noreferrer">פתיחת הקובץ</a>}</span></label>)}</div>{myVotes.some(v=>v.challenge_id===active.id) ? <p className="success"><Check size={16}/> כבר הצבעת באתגר הזה</p>:<button className="primary" disabled={busy||voteIds.length!==2} onClick={castVotes}>שליחת שתי ההצבעות ({voteIds.length}/2)</button>}</div>}
            {showResults && <div className="submit-box"><h3>האתגר הסתיים</h3><p>כל הכבוד למשתתפים! התוצאות והניקוד מופיעים בלשונית הניקוד.</p></div>}
          </article>
          <aside className="panel side-panel"><div className="panel-head"><h3><Users size={18}/> משתתפים</h3><span className="count">{players.length}</span></div><div className="players-list">{players.map(p=><div className="player-line" key={p.id}><span className="avatar">{p.nickname.slice(0,1)}</span><span>{p.nickname}</span>{p.is_admin&&<Crown size={14} className="gold-text"/>}</div>)}</div><div className="side-note"><b>איך צוברים נקודות?</b><p>נקודה אחת על הגשה ועוד נקודה על כל הצבעה שההגשה מקבלת.</p></div></aside>
        </section> : <div className="panel empty"><Trophy size={32}/><h2>עדיין אין אתגר</h2><p>כשיתווסף אתגר חדש הוא יופיע כאן.</p></div>}
        <section className="panel upcoming"><div className="panel-head"><h3>אתגרים קודמים ובאים</h3><span className="muted">{challenges.length} אתגרים</span></div>{challenges.map(c=><button className="challenge-row" key={c.id} onClick={()=>setSelected(c.id)}><span className="mini-icon">{kindIcon(c.submission_type)}</span><span className="row-main"><b>{c.title}</b><small>{fmt(c.starts_at)}</small></span><span className={`status ${phaseLabel(c)==='הגשות פתוחות'?'green':''}`}>{phaseLabel(c)}</span></button>)}</section>
      </>}
      {tab==='scores' && <section className="panel"><div className="panel-head"><h2>טבלת הניקוד</h2><RefreshCw size={16} onClick={refresh}/></div><div className="score-list">{scores.map((s,i)=><div className="score-row" key={s.player_id}><span className="rank">{i+1}</span><span className="avatar">{(s.nickname||'?').slice(0,1)}</span><b>{s.nickname}</b><strong>{s.points} נק׳</strong></div>)}</div><div className="weekly"><b>מצטיין השבוע האחרון</b><p>{weeklyScores[0]?.points > 0 ? weeklyScores[0].nickname : 'הניקוד יתעדכן לאחר ההגשות'}</p><small>הניקוד המצטבר מוצג בנפרד.</small></div></section>}
      {tab==='history' && <section className="panel"><h2>היסטוריית אתגרים</h2>{challenges.filter(c=>phaseLabel(c)==='הסתיים').map(c=><div className="history-card" key={c.id}><b>{c.title}</b><small>{fmt(c.starts_at)}</small><p>{c.description}</p><span>{submissions.filter(s=>s.challenge_id===c.id).length} הגשות</span></div>)}</section>}
      {tab==='admin' && isAdmin && <section className="panel admin-panel"><h2>ניהול המשחק</h2><p className="muted">הוספת אתגר חדש. זמני ההגשה וההצבעה יוגדרו כברירת מחדל ל־06:00, 17:00 ו־20:00.</p><input value={newChallenge.title} onChange={e=>setNewChallenge({...newChallenge,title:e.target.value})} placeholder="כותרת האתגר"/><textarea value={newChallenge.description} onChange={e=>setNewChallenge({...newChallenge,description:e.target.value})} placeholder="הסבר קצר על האתגר"/><select value={newChallenge.submission_type} onChange={e=>setNewChallenge({...newChallenge,submission_type:e.target.value})}><option value="text">טקסט</option><option value="photo">תמונה</option><option value="audio">הקלטה</option></select><button className="primary" disabled={busy||!newChallenge.title.trim()} onClick={addChallenge}>הוספת אתגר</button><h3>מחיקת אתגר</h3>{challenges.map(c=><div className="admin-row" key={c.id}><span>{c.title}</span><button className="danger" onClick={()=>deleteChallenge(c.id)}>מחיקה</button></div>)}</section>}
      <footer>נבנה למשפחה באהבה <span>✦</span></footer>
    </main>
  </div>
}

function SetupScreen(){return <div className="login-wrap"><div className="login-card"><div className="crest">✦</div><h1>עוד רגע מתחילים</h1><p>חסרים פרטי החיבור ל־Supabase. יש להגדיר ב־Render את שתי משתני הסביבה שמופיעים בקובץ README.</p></div></div>}
