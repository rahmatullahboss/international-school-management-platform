import { createHttpDatabase, type HttpDatabase } from '@school/database';

import { type AuthLoginBindings } from './auth-login-routes.js';
import { DurableAuthStore } from './auth-durable-store.js';
import { isAllowedAuthMutationOrigin } from './auth-logout.js';
import { createSchoolInvitation, digestSchoolInvitation } from './school-invitation-token.js';
import { sendSchoolMail, type SchoolMailBindings } from './school-mail.js';
import { createSchoolMfaSecret, matchSchoolMfaCounter, openSchoolMfa, sealSchoolMfa } from './school-mfa.js';
import { authenticateSchoolPassword } from './school-native-session.js';
import { hashSchoolPassword, isSchoolPasswordAcceptable } from './school-password.js';

export interface SchoolNativeBindings extends AuthLoginBindings, SchoolMailBindings {
  readonly AUTH_NATIVE_ENABLED?: string;
  readonly AUTH_NATIVE_MFA_KEY?: string;
  readonly AUTH_NATIVE_PUBLIC_ORIGIN?: string;
}

interface Row extends Record<string, unknown> {
  value: boolean;
}
interface EnrollmentRow extends Record<string, unknown> {
  email: string;
  mfa_envelope: string | null;
}
interface CredentialRow extends Record<string, unknown> {
  subject: string;
  password_hash: string;
  mfa_envelope: string;
  email_verified: boolean;
  disabled: boolean;
}

function json(payload: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(payload, {status,headers:{'cache-control':'no-store','referrer-policy':'no-referrer', ...headers}});
}
function error(code: string, status: number): Response {
  return json({error:{code}},status);
}
function config(env: SchoolNativeBindings): boolean {
  return env.AUTH_NATIVE_ENABLED === 'true' &&
    !!env.DATABASE_URL?.trim() &&
    (env.AUTH_SESSION_SECRET?.length ?? 0) >= 32 &&
    (env.AUTH_NATIVE_MFA_KEY?.length ?? 0) >= 32 &&
    env.AUTH_MEMBERSHIP_SOURCE === 'database' &&
    env.AUTH_SESSION_REGISTRY_SOURCE === 'database' &&
    env.AUTH_PERMISSION_SOURCE === 'database' &&
    !!env.RESEND_API_KEY?.trim() && !!env.RESEND_FROM_EMAIL?.trim() &&
    !!env.AUTH_NATIVE_PUBLIC_ORIGIN &&
    isAllowedAuthMutationOrigin(env.AUTH_ALLOWED_WEB_ORIGINS,env.AUTH_NATIVE_PUBLIC_ORIGIN);
}
async function bool(db: HttpDatabase, sql: string, args: readonly (string|number)[]): Promise<boolean> {
  const rows = await db.query<Row>(sql,[...args]);
  return rows.length === 1 && rows[0]?.value === true;
}
async function body(request: Request): Promise<Record<string,unknown>|undefined> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return undefined;
  if (!request.body) return undefined;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let text = '', size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > 8192) { await reader.cancel(); return undefined; }
      text += decoder.decode(next.value,{stream:true});
    }
    text += decoder.decode();
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string,unknown> : undefined;
  } catch { return undefined; }
  finally { reader.releaseLock(); }
}
function field(input: Record<string,unknown>,key: string): string {
  return typeof input[key] === 'string' ? input[key] : '';
}
function emailAddress(input: string): string | undefined {
  const email = input.trim().toLowerCase();
  return email.length<=254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/u.test(email) ? email : undefined;
}
async function readEnrollment(db: HttpDatabase,digest: string): Promise<EnrollmentRow|undefined> {
  const rows=await db.query<EnrollmentRow>('SELECT email,mfa_envelope FROM iam.school_native_enrollment_read($1::text)',[digest]);
  return rows.length===1 ? rows[0] : undefined;
}

export async function handleSchoolNativeRequest(request: Request,env: SchoolNativeBindings): Promise<Response|undefined> {
  const path=new URL(request.url).pathname;
  if (!path.startsWith('/auth/v1/native/')) return undefined;
  if(path==='/auth/v1/native/readiness') {
    if(request.method!=='GET') return error('method-not-allowed',405);
    if(!config(env)) return json({schemaVersion:1,ready:false});
    try {
      const db=createHttpDatabase(env.DATABASE_URL!);
      const ready=await bool(db,"SELECT to_regprocedure('iam.school_native_complete(text,text,text,bigint)') IS NOT NULL AS value",[]);
      return json({schemaVersion:1,ready});
    } catch { return json({schemaVersion:1,ready:false}); }
  }
  if(request.method!=='POST') return error('method-not-allowed',405);
  if(!config(env)) return error('native-auth-unavailable',503);
  if(!isAllowedAuthMutationOrigin(env.AUTH_ALLOWED_WEB_ORIGINS,request.headers.get('origin')??undefined)) return error('origin-denied',403);
  const input=await body(request);
  if(!input) return error('invalid-request',400);
  const db=createHttpDatabase(env.DATABASE_URL!);
  const mfaKey=env.AUTH_NATIVE_MFA_KEY!;
  const origin=env.AUTH_NATIVE_PUBLIC_ORIGIN!;
  try {
    if(path==='/auth/v1/native/signup') {
      const email=emailAddress(field(input,'email'));
      const school=field(input,'schoolName').trim(),owner=field(input,'ownerName').trim();
      if(!email||!school||school.length>160||!owner||owner.length>160) return error('invalid-request',400);
      const {token,tokenDigest}=await createSchoolInvitation();
      const created=await bool(db,'SELECT iam.school_native_begin($1,$2,$3,$4) AS value',[email,school,owner,tokenDigest]);
      if(created) {
        const link=new URL(`/signup#token=${token}`,origin).href;
        const result=await sendSchoolMail(env,{to:email,subject:'Verify your school registration',text:`Complete your school registration within 30 minutes:\n${link}\nIf you did not request this, ignore this email.`,idempotencyKey:`school-signup/${tokenDigest}`});
        if(!result.ok) return error('mail-unavailable',503);
      }
      return json({accepted:true},202);
    }
    if(path==='/auth/v1/native/enrollment'||path==='/auth/v1/native/complete') {
      const digest=await digestSchoolInvitation(field(input,'token'));
      if(!digest) return error('invalid-or-expired-link',400);
      let enrollment=await readEnrollment(db,digest);
      if(!enrollment) return error('invalid-or-expired-link',400);
      if(path.endsWith('/enrollment')) {
        if(!enrollment.mfa_envelope) {
          const secret=createSchoolMfaSecret();
          await bool(db,'SELECT iam.school_native_enrollment_mfa($1,$2) AS value',[digest,sealSchoolMfa(secret,mfaKey,enrollment.email)]);
          enrollment=await readEnrollment(db,digest);
        }
        if(!enrollment?.mfa_envelope) return error('invalid-or-expired-link',400);
        const secret=openSchoolMfa(enrollment.mfa_envelope,mfaKey,enrollment.email);
        return json({secret,email:enrollment.email});
      }
      const password=field(input,'password');
      if(!enrollment.mfa_envelope||!isSchoolPasswordAcceptable(password)) return error('invalid-request',400);
      const counter=matchSchoolMfaCounter(openSchoolMfa(enrollment.mfa_envelope,mfaKey,enrollment.email),field(input,'code'));
      if(counter===undefined) return error('invalid-code',400);
      const hash=await hashSchoolPassword(password);
      const completed=await bool(db,'SELECT iam.school_native_complete($1,$2,$3,$4) AS value',[digest,hash,enrollment.mfa_envelope,counter]);
      return completed?json({created:true},201):error('invalid-or-expired-link',400);
    }
    if(path==='/auth/v1/native/login') {
      const auth=new DurableAuthStore(db);
      const result=await authenticateSchoolPassword({email:field(input,'email'),password:field(input,'password'),mfaCode:field(input,'code'),sessionSecret:env.AUTH_SESSION_SECRET!},{
        findCredential:async email=>{
          const rows=await db.query<CredentialRow>('SELECT * FROM iam.school_native_lookup($1::text)',[email]);
          const row=rows.length===1?rows[0]:undefined;
          return row?{subject:row.subject,passwordHash:row.password_hash,mfaEnvelope:row.mfa_envelope,emailVerified:row.email_verified,disabled:row.disabled}:undefined;
        },
        verifyMfa:async (credential,email,code,now)=>{
          if(!credential.mfaEnvelope) return false;
          const counter=matchSchoolMfaCounter(openSchoolMfa(credential.mfaEnvelope,mfaKey,email),code,now);
          return counter!==undefined&&bool(db,'SELECT iam.school_native_consume_mfa($1,$2) AS value',[credential.subject,counter]);
        },
        resolveMembership:(identity,selection)=>auth.resolveMembership(identity,selection),
        registerSession:claims=>auth.registerSession(claims),
      });
      return result.ok?json({authenticated:true},200,{'set-cookie':result.setCookie}):error(result.code,result.code==='unavailable'?503:401);
    }
    return error('not-found',404);
  } catch { return error('native-auth-unavailable',503); }
}
