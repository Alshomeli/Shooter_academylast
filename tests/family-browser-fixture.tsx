import React,{useCallback,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../src/index.css';
import {ParentPortal} from '../src/views/ParentPortal';
import {Subscriptions} from '../src/views/Subscriptions';
import {supabase} from '../src/lib/supabase';
import type {CurrentUser, Player, Subscription} from '../src/types';

if (!['127.0.0.1','localhost'].includes(location.hostname) || !/^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/.test(import.meta.env.VITE_SUPABASE_URL)) throw Error('Fixture is local only');
const query=new URLSearchParams(location.search);
const role=query.get('role')==='manager'?'manager':'parent';
const ids=(query.get('ids')||'').split(',');
const noop=()=>{},asyncNoop=async()=>{};
export function Demo(){
 const [uid,setUid]=useState(''),[players,setPlayers]=useState<Player[]>([]),[subs,setSubs]=useState<Subscription[]>([]),[err,setErr]=useState('');
 const refresh=useCallback(async ()=>{
  const {data,error}=await supabase.auth.getUser();
  const key=data.user?.id;if(error||!key)throw Error(error?.message||'missing session');
  const [pp,ss]=await Promise.all([
  supabase.from('players').select('id,name,birth_date,jersey_number,team_id,parent_id,status,joined_date').in('id',ids).order('name'),
  supabase.from('subscriptions').select('id,player_id,plan_type,amount,start_date,end_date,status,paid_at').in('player_id',ids).order('amount',{ascending:false})]);
  if(pp.error||ss.error)throw Error(pp.error?.message||ss.error?.message);
  if(pp.data?.length!==2||ss.data?.length!==2)throw Error('Fixture sibling data not visible to '+role);
  setPlayers(pp.data.map(p=>({id:p.id,name:p.name,birthDate:p.birth_date,bloodType:'',jerseyNumber:p.jersey_number??0,position:'',teamId:p.team_id??'',parentName:'Synthetic Parent',parentPhone:'',parentEmail:'',parentId:p.parent_id,status:p.status,notes:'',joinedDate:p.joined_date})));
  setSubs(ss.data.map(s=>({id:s.id,playerId:s.player_id,planType:s.plan_type||'monthly',amount:Number(s.amount),startDate:s.start_date,endDate:s.end_date,status:s.status,paidAt:s.paid_at||undefined})));
  setUid(key);
 },[]);
 useEffect(()=>{void refresh().catch(e=>{setErr(String(e));throw e})},[refresh]);
 if(err)return <pre role="alert">{err}</pre>;
 if(!uid)return <p>Loading isolated fixture</p>;
 if(role==='manager')return <Subscriptions activeRole="manager" lang="en" subscriptions={subs} players={players} transactions={[]} parents={[]} staff={[]} settings={null} onPayment={asyncNoop} onSubscriptionsChange={asyncNoop} onTransactionsChange={noop} onRefresh={refresh}/>;
 const user: CurrentUser={id:uid,authUserId:uid,name:'Synthetic parent',role:'parent'};
 return <ParentPortal user={user} players={players} subscriptions={subs} attendance={[]} teams={[]} trainings={[]} evaluations={[]} settings={null} lang="en" setLang={noop} darkMode={false} setDarkMode={noop} onLogout={noop} onRefresh={refresh}/>;
}
createRoot(document.getElementById('root')!).render(<Demo/>);
