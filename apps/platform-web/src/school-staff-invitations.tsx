import { useEffect, useState, type FormEvent, type ReactElement } from 'react';

interface Staff { id: string; name: string; email: string }
interface Invitation { id:string; staffId:string; email:string; role:string; status:string; delivery:string; expiresAt:string }
const roleLabels: Record<string,string> = {teacher:'Teacher',admissions:'Office Staff',finance:'Accountant',cashier:'Cashier'};
interface Snapshot { staff:Staff[]; invitations:Invitation[] }

async function request(fields:Record<string,string>):Promise<Record<string,unknown>> {
  const response=await fetch('/auth/v1/native/invitations',{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'content-type':'application/json'},body:JSON.stringify(fields)});
  if(!response.ok) throw new Error('আমন্ত্রণের কাজটি সম্পন্ন হয়নি। অনুমতি, ইমেইল এবং কিছুক্ষণ পরে আবার চেষ্টা করুন।');
  return await response.json() as Record<string,unknown>;
}

export function SchoolStaffInvitations():ReactElement {
  const [snapshot,setSnapshot]=useState<Snapshot>({staff:[],invitations:[]});
  const [status,setStatus]=useState('লোড হচ্ছে…');
  const [busy,setBusy]=useState(false);
  async function reload():Promise<void> {
    try {
      const value=await request({action:'list'});
      if(!Array.isArray(value.staff)||!Array.isArray(value.invitations)) throw new Error('Invalid response');
      setSnapshot({staff:value.staff as Staff[],invitations:value.invitations as Invitation[]});setStatus('');
    } catch { setStatus('আমন্ত্রণের তালিকা পাওয়া যাচ্ছে না।'); }
  }
  useEffect(()=>{void reload();},[]);
  async function change(fields:Record<string,string>):Promise<void> {
    if(busy)return;
    setBusy(true);
    try {
      const value=await request(fields);
      await reload();
      setStatus(value.delivery==='failed'?'ইমেইল পাঠানো যায়নি। পরে আবার পাঠান।':fields.action==='revoke'?'আমন্ত্রণ বাতিল হয়েছে।':'আমন্ত্রণ পাঠানোর অনুরোধ গৃহীত হয়েছে।');
    } catch(error) {setStatus(error instanceof Error?error.message:'আমন্ত্রণের কাজ ব্যর্থ।');}
    finally {setBusy(false);}
  }
  function submit(event:FormEvent<HTMLFormElement>):void {
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    void change({action:'issue',staffId:String(fields.get('staffId')??''),role:String(fields.get('role')??'')});
  }
  return <section className="school-invitation-panel">
    <h1>কর্মীদের অ্যাকাউন্ট ও আমন্ত্রণ</h1>
    <p>প্রথমে শিক্ষক ও কর্মচারী নিবন্ধন করুন। এরপর তার নিবন্ধিত ইমেইলে নির্দিষ্ট ভূমিকার আমন্ত্রণ পাঠান।</p>
    <p><a href="/admin/staff">শিক্ষক ও কর্মচারী নিবন্ধন</a></p>
    <form onSubmit={submit} className="school-invitation-form">
      <label>কর্মী<select name="staffId" required defaultValue=""><option value="" disabled>কর্মী নির্বাচন করুন</option>{snapshot.staff.map(staff=><option key={staff.id} value={staff.id}>{staff.name} — {staff.email}</option>)}</select></label>
      <label>Role<select name="role" required><option value="teacher">Teacher</option><option value="admissions">Office Staff</option><option value="finance">Accountant</option><option value="cashier">Cashier — ফি আদায় ও রসিদ</option></select></label>
      <button type="submit" disabled={busy||!snapshot.staff.length}>Send invitation</button>
    </form>
    {status&&<p role="status">{status}</p>}
    <div className="school-invitation-table"><table><thead><tr><th>Email</th><th>Role</th><th>Status</th><th>Delivery</th><th>Action</th></tr></thead><tbody>
    {snapshot.invitations.map(invite=><tr key={invite.id}><td>{invite.email}</td><td>{roleLabels[invite.role]??invite.role}</td><td>{invite.status}</td><td>{invite.delivery}</td><td>
      {['pending','expired','revoked'].includes(invite.status)&&snapshot.staff.some(staff=>staff.id===invite.staffId)&&<button type="button" disabled={busy} onClick={()=>void change({action:'issue',staffId:invite.staffId,role:invite.role})}>Resend</button>}
      {invite.status==='pending'&&<button type="button" disabled={busy} onClick={()=>void change({action:'revoke',invitationId:invite.id})}>Revoke</button>}
    </td></tr>)}</tbody></table></div>
    {!snapshot.invitations.length&&<p>এখনো কোনো আমন্ত্রণ নেই।</p>}
  </section>;
}
