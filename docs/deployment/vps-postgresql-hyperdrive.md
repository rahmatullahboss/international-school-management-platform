# নিজস্ব VPS-এর PostgreSQL ও Cloudflare Hyperdrive

**পর্যালোচনা ২ ডিসেম্বর ২০২৬।** v1.0-এর লক্ষ্য হলো VPS-এ PostgreSQL রাখা এবং বর্তমান Cloudflare API Worker থেকে Hyperdrive দিয়ে সংযোগ করা। এই নথি পরের বাস্তবায়ন এজেন্টের হ্যান্ডঅফ। ক্লাউডে সংযোগ সক্রিয় করার প্রমাণ এখনো বাকি।

```mermaid
flowchart LR
  A[Cloudflare API Worker] --> B[Hyperdrive]
  B --> C[Workers VPC Service]
  C --> D[Cloudflare Tunnel]
  D --> E[(VPS PostgreSQL)]
```

## বর্তমান কোডের রিভিউ

| অংশ | মার্জ করা `main@3c45dd6`-এ অবস্থা | বাস্তবায়নের কাজ |
| --- | --- | --- |
| PostgreSQL স্কিমা | মাইগ্রেশন, tenant RLS, লেজার, অ্যাটেনডেন্স ও অনুমতিনির্ভর ডেটাবেস ফাংশন PostgreSQL-এ তৈরি। [ডেটাবেস ভিত্তি](../../infra/database/README.md) | বিদ্যমান SQL ও হিসাবের নিয়ম রেখে খালি VPS পরীক্ষামূলক ডেটাবেসে মাইগ্রেশন চালান। |
| সংযোগ ড্রাইভার | ডেটাবেস অ্যাডাপ্টারে `@neondatabase/serverless`। একক কুয়েরি ও ট্রানজ্যাকশনের আলাদা ইন্টারফেস আছে। [সংযোগ কোড](../../packages/database/src/connection.ts) | মানক PostgreSQL প্রোটোকলের `pg` ব্যবহার করুন। কলকারীদের কুয়েরি ফল, প্যারামিটার, সময় ও টাকার ধরন এবং ত্রুটি চুক্তি সচল রাখুন। |
| Worker | API `DATABASE_URL` এবং প্রজেকশন জব `RUNTIME_PROJECTION_DATABASE_URL` ব্যবহার করে। Wrangler কনফিগে Hyperdrive binding নেই। দেখা Cloudflare অ্যাকাউন্টের তালিকায় এই স্কুল প্রজেক্টের নামে Hyperdrive configuration পাওয়া যায়নি। [Worker entry](../../apps/platform-api/src/entry.ts), [Wrangler কনফিগ](../../apps/platform-api/wrangler.jsonc), [Scheduled worker](../../apps/platform-api/src/runtime-projection-scheduled.ts) | HTTP ও scheduled entry-তে সংযোগ মোড এক জায়গায় সমাধান করুন। API ও scheduled job-এর জন্য আলাদা least-privilege credentials রাখুন। |
| CI | প্রধান CI-তে লাইভ Neon secret প্রয়োজন এমন driver test আছে। `main`-এর বিদ্যমান CI-তে auth migration verifier ১৬টি আশা করে ২৭টি পায়। [CI workflow](../../.github/workflows/ci.yml), [ব্যর্থ রান](https://github.com/rahmatullahboss/international-school-management-platform/actions/runs/46843128121) | প্রধান driver gate-টি CI-এর নিজস্ব PostgreSQL সার্ভিসে চালান। auth migration যাচাই বর্তমান ম্যানিফেস্টের সঙ্গে মিলিয়ে পুনরায় চালান। |

ঐতিহাসিক `integration/vps-postgres-20261015` ব্রাঞ্চে API ও PostgreSQL দুটোই VPS-এ চালানোর প্রস্তাব আছে। বর্তমান সিদ্ধান্তে API Worker Cloudflare-এ থাকবে এবং VPS PostgreSQL-এর নেটওয়ার্ক পথ হবে Hyperdrive। ডেটাবেস স্কিমা একই থাকবে।

## বাস্তবায়ন এজেন্টের নির্দেশনা

1. `packages/database`-এ সাধারণ PostgreSQL অ্যাডাপ্টার সম্পূর্ণ করুন। Worker-এর প্রতিটি invocation-এর ভেতরে client খোলা ও বন্ধ করুন। একাধিক SQL স্টেটমেন্টের ট্রানজ্যাকশন একই client-এ `BEGIN`/`COMMIT` বা `ROLLBACK` দিয়ে চালান। বর্তমানে যে অ্যাপ স্টোরগুলো ডেটাবেস ফাংশন দিয়ে একক কুয়েরি করে, তাদের চুক্তি বজায় রাখুন। [Cloudflare-এর `pg` গাইড](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/node-postgres/), [সংযোগের জীবনচক্র](https://developers.cloudflare.com/hyperdrive/concepts/connection-lifecycle/)
2. Worker-এ `DATABASE_TRANSPORT=hyperdrive` হলে API-এর জন্য `HYPERDRIVE.connectionString` ও প্রজেকশন জবের জন্য `RUNTIME_PROJECTION_HYPERDRIVE.connectionString` ব্যবহার করুন। নির্বাচিত binding অনুপস্থিত হলে সংশ্লিষ্ট পথ readiness-এ unavailable দেখাবে। পুরনো URL-এ নীরব fallback বা দুই ভূমিকা একই login-এ চলবে না। সরাসরি স্ট্যান্ডার্ড PostgreSQL URL স্থানীয় উন্নয়ন ও পরীক্ষায় ব্যবহার করুন।
3. বর্তমান PostgreSQL ম্যানিফেস্ট, `pgcrypto`, `citext`, tenant RLS, লেনদেনের মধ্যে `SET LOCAL` বা `set_config(..., true)` এবং `pg_advisory_xact_lock` সচল রাখুন। Hyperdrive একটি ট্রানজ্যাকশনের জন্য একই origin connection ধরে এবং পরে সেটিং রিসেট করে। `LISTEN`/`NOTIFY`, session-level advisory lock ও স্থায়ী session state Hyperdrive-এর বাইরে রাখুন। ব্যাকআপ, restore ও SQL মাইগ্রেশনের জন্য সরাসরি ব্যক্তিগত PostgreSQL সংযোগ ব্যবহার করুন। [Hyperdrive pooling](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/), [সমর্থিত PostgreSQL বৈশিষ্ট্য](https://developers.cloudflare.com/hyperdrive/reference/supported-databases-and-features/)
4. ড্রাইভার বদলের সঙ্গে package lock, dependency notices/SBOM এবং বর্তমান ডেটাবেস নীতি মিলিয়ে নিন। সাধারণ build, CI ও staging-এর নতুন পথে Neon driver, API key বা database secret লাগবে না। পুরনো Neon যাচাইয়ের রেকর্ডগুলো ঐতিহাসিক প্রমাণ হিসেবে রাখুন।

একই worktree-তে আগের সংক্ষিপ্ত পাসের অসম্পূর্ণ খসড়া থাকলে `git status` ও diff দেখুন। খসড়ায় Worker binding নির্বাচন, `pg` অ্যাডাপ্টার, পরীক্ষা ও CI পরিবর্তন শুরু হয়েছে। আপনার প্রথম কাজ হবে সেগুলো review করে বর্তমান সিদ্ধান্তের সঙ্গে মেলানো এবং নিচের পূর্ণ যাচাই চালানো।

## VPS ও Cloudflare কনফিগারেশন

1. VPS-এ PostgreSQL-এর যাচাই করা সংস্করণ ইনস্টল বা নির্বাচন করুন। Cloudflare Tunnel process যে ব্যক্তিগত IP বা লোকাল ঠিকানায় পৌঁছাতে পারে সেখানে PostgreSQL bind করুন। PostgreSQL-এর TLS সার্টিফিকেট ও hostname মিলিয়ে রাখুন এবং `pg_hba.conf`-এ TLS ও SCRAM দিয়ে প্রয়োজনীয় login সীমাবদ্ধ করুন। ইন্টারনেটে ৫৪৩২ পোর্ট খুলতে হবে না।
2. আলাদা migration/backup account এবং দুটি runtime login তৈরি করুন। API login-কে `app_production_runtime` সদস্যপদ এবং projection login-কে `app_projection_worker` সদস্যপদ দিন। Runtime login হবে `NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`। প্রতিটি login তার নির্ধারিত credential readiness function পাস করে কি না পরীক্ষা করুন। ম্যানিফেস্টের শুরু থেকে ক্রম Git commit-এর সঙ্গে মিলিয়ে নিন। [বর্তমান production manifest chain](../../infra/database/production-projection-worker-migration-manifest.json)
3. VPS-এ `cloudflared` চালিয়ে Tunnel তৈরি করুন। সেই Tunnel দিয়ে PostgreSQL-এর ব্যক্তিগত hostname ও port-এ TCP Workers VPC Service তৈরি করুন এবং `postgresql` app protocol নির্বাচন করুন। Origin-এর hostname ও CA যাচাই চালু রাখুন। Workers VPC না পাওয়া গেলে Tunnel ও Cloudflare Access service token দিয়ে একই ব্যক্তিগত সংযোগ করুন। [Workers VPC পদ্ধতি](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database-vpc/), [Tunnel ও Access পদ্ধতি](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database/)
4. Cloudflare-এ API ও projection-এর জন্য দুটি **query cache বন্ধ** Hyperdrive configuration তৈরি করুন। Login/password Cloudflare-এর credential ক্ষেত্রেই দিন। দুটির origin pool limit মিলিয়ে VPS-এর `max_connections`-এর মধ্যে রাখুন এবং মাইগ্রেশন/ব্যাকআপের জন্য সংযোগ বরাদ্দ রাখুন। স্টেজিং ও প্রোডাকশন পৃথক ডেটাবেস ও binding ID পাবে। [Query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/), [Origin pool tuning](https://developers.cloudflare.com/hyperdrive/concepts/connection-pooling/)
5. নিজস্ব দুই ID পাওয়ার পর `apps/platform-api/wrangler.jsonc`-এর উপযুক্ত `env.staging` বা `env.production` অংশে `hyperdrive` array যোগ করুন এবং `vars`-এ `DATABASE_TRANSPORT` দিন। বিদ্যমান `vars`, rate limit ও cron config ধরে রাখুন। নিচের উদাহরণে শুধু নতুন অংশ আছে।

```jsonc
{
  "hyperdrive": [
    { "binding": "HYPERDRIVE", "id": "<api-hyperdrive-id>" },
    { "binding": "RUNTIME_PROJECTION_HYPERDRIVE", "id": "<projection-hyperdrive-id>" }
  ],
  "vars": { "DATABASE_TRANSPORT": "hyperdrive" }
}
```

Wrangler local dev-এ পরীক্ষামূলক PostgreSQL দিতে `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` এবং `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_RUNTIME_PROJECTION_HYPERDRIVE` ব্যবহার করুন। লোকাল dev আসল Hyperdrive পুল বা ক্লাউড থেকে VPS-এর নেটওয়ার্ক পথ পরীক্ষা করে না। [Hyperdrive local development](https://developers.cloudflare.com/hyperdrive/configuration/local-development/)

## গ্রহণযোগ্যতার শর্ত

- [ ] আলাদা PostgreSQL-এ প্রথম থেকে এবং অনুমোদিত আগের সংস্করণ থেকে বর্তমান মাইগ্রেশন হয়েছে। ব্যাকআপ আলাদা ডেটাবেসে তুলে রেকর্ড ও অনুমতি মিলেছে।
- [ ] Worker dry-run ও local smoke-এ API এবং scheduled job সঠিক binding নিয়েছে। দুটির যেকোনো একটি সরিয়ে সংশ্লিষ্ট পথ নিরাপদভাবে ব্যর্থ হয়েছে। DB owner এবং ভুল login-এর readiness প্রত্যাখ্যাত হয়েছে।
- [ ] এক ট্রানজ্যাকশনে tenant context দৃশ্যমান, পাশাপাশি অন্য সংযোগে অদৃশ্য এবং rollback/commit-এর পর পরিষ্কার। ট্রানজ্যাকশন advisory lock ছেড়েছে। ক্রস-স্কুল API/DB access ও projection role-এর ক্ষমতা নেতিবাচক পরীক্ষায় যাচাই হয়েছে।
- [ ] অনুমোদিত ক্লাউড staging Worker থেকে আসল Hyperdrive ও VPS দিয়ে API credential check, প্রকৃত পরীক্ষামূলক লগইন, নিবন্ধন/হাজিরা save-then-read এবং scheduled projection চলেছে। ফি কাজ প্রস্তুত হলে একই রশিদ অনুরোধ পুনরায় পাঠানো, সমসাময়িক জমা, আংশিক আদায় ও উল্টো লেনদেন যাচাই হয়েছে।
- [ ] অ্যাপ, CI এবং নতুন staging পথ Neon credentials ছাড়াই কাজ করছে। Client URL বা পাসওয়ার্ড লগ, Git বা রিলিজ প্রমাণে নেই।

বিদ্যমান হোস্টে বাস্তব স্কুল রেকর্ড আছে কি না আগে অনুমোদিত সমষ্টিগত যাচাইয়ে নির্ধারণ করুন। খালি বা কেবল টেস্ট ডেটা হলে VPS-এ নতুন স্কিমা দিয়েই শুরু করা যাবে। বাস্তব রেকর্ড থাকলে স্কুলের অনুমোদন, প্রমাণিত backup/restore, লিখন থামানোর সময়, রেকর্ড ও লেজার মিলিয়ে দেখার পদ্ধতি এবং প্রত্যাবর্তন পরিকল্পনা নিয়ে cutover করুন। নতুন VPS-এ লেখা শুরুর পর পুরনো হোস্টে ফেরার আগে ওই লেখাগুলো পুনর্মিলন করুন।
