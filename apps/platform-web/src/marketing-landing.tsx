import { useState, type ReactElement } from 'react';
import { isCapacitorNative, resolveAndroidApkDownloadUrl } from './native-runtime';
import './marketing-landing.css';

type Language = 'bn' | 'en';

const content = {
  bn: {
    top: 'স্কুল ও মাদ্রাসা পরিচালনার আধুনিক, সহজ উপায়',
    nav: ['সুবিধা', 'যাদের জন্য', 'প্রশ্নোত্তর'],
    demo: 'প্রতিষ্ঠান লগইন',
    hero: 'স্কুল, আলিয়া ও কওমি-হিফজ মাদ্রাসা—সব এক প্ল্যাটফর্মে।',
    lead: 'দৈনিক হাজিরা, ফি আদায়, থার্মাল POS ও A5 রসিদ, লিল্লাহ/যাকাত ফান্ড, হিফজ অগ্রগতি এবং আবাসিক খুরুজ—সব কাজ অফলাইন-সাপোর্টসহ এক জায়গায়।',
    primary: 'সফটওয়্যারের নমুনা দেখুন',
    secondary: 'প্রতিষ্ঠান লগইন',
    note: 'নমুনা প্রিভিউতে কোনো বাস্তব শিক্ষার্থী বা আর্থিক তথ্য নেই।',
    ribbon: 'কাগজের রেজিস্টার ছেড়ে প্রথম দিনেই ডিজিটাল অফিস',
    introTitle: 'ছড়িয়ে থাকা খাতা নয়। একটি স্পষ্ট কর্মপ্রবাহ।',
    introText:
      'প্রধান শিক্ষক বা মুহতামিম, অফিস, শিক্ষক-উস্তাদ ও হিসাবরক্ষকের জন্য অনুমতি অনুযায়ী আলাদা কর্মপরিসর—একই প্রতিষ্ঠানের তথ্যের সঙ্গে যুক্ত।',
    features: [
      [
        'স্কুল, আলিয়া ও কওমি-হিফজ মোড',
        'প্রতিষ্ঠানের ধরন অনুযায়ী শ্রেণি/জামাত, প্রধান শিক্ষক/মুহতামিম, বাংলা ও ইংরেজি ভাষা এক ক্লিকে পরিবর্তন।',
      ],
      [
        '৩০ সেকেন্ডে হাজিরা ও অফলাইন সিঙ্ক',
        'নেটওয়ার্ক ছাড়াই IndexedDB-তে হাজিরা ও ফি সংরক্ষণ; নেট ফিরলেই অটো-সিঙ্ক ও অনুপস্থিতিতে সরাসরি WhatsApp বার্তা।',
      ],
      [
        'থার্মাল POS (58/80mm) ও A5 রসিদ',
        'ক্যাশ কাউন্টার, শ্রেণিভিত্তিক বকেয়া তালিকা, ৫৮/৮০ মিমি থার্মাল রসিদ ও ডুয়াল-কপি A5 রসিদ প্রিন্ট।',
      ],
      [
        'লিল্লাহ, যাকাত ও সাদাকাহ ফান্ড',
        'টিউশন ফি থেকে সম্পূর্ণ আলাদা অনুদান লেজার, তাৎক্ষণিক রসিদ এবং ক্যাশবুকে পৃথক ব্যালেন্স।',
      ],
      [
        'হিফজ অগ্রগতি ও আবাসিক খুরুজ',
        'সবক, সাতসবক, আমুখতা, পারা (১–৩০) লগ, রুম-সিট বরাদ্দ এবং অভিভাবক-যাচাইকৃত ছুটি/খুরুজ রেজিস্টার।',
      ],
      [
        'পরীক্ষা, সনদ ও বেতন স্লিপ',
        'নম্বর, মার্কশিট, ছাড়পত্র (TC), প্রত্যয়নপত্র, স্টাফ অগ্রিম-কর্তনসহ মাসিক বেতন স্লিপ।',
      ],
    ],
    personaTitle: 'প্রত্যেকের জন্য নিজের কাজের জায়গা।',
    personaIntro: 'প্রশাসন, অফিস, শিক্ষক ও হিসাবরক্ষকের কাজের জন্য অনুমতি অনুযায়ী আলাদা কর্মপরিসর।',
    personas: [
      [
        'স্কুল প্রশাসন',
        'ভর্তি, বকেয়া, উপস্থিতি ও জরুরি সিদ্ধান্তের সারাংশ',
        '/admin',
        'অ্যাডমিন ডেমো',
      ],
      ['শিক্ষক', 'আজকের ক্লাস, উপস্থিতি ও মূল্যায়ন', '/teacher', 'শিক্ষক ডেমো'],
      ['অফিস ও ভর্তি', 'শিক্ষার্থী নিবন্ধন, শ্রেণি ও নথি', '/admissions', 'অফিস'],
      ['হিসাবরক্ষক', 'ফি আদায়, রসিদ, আয়-ব্যয় ও বেতন', '/finance', 'হিসাব'],
    ],
    localTitle: 'বাংলাদেশে শুরু, বিশ্বজুড়ে ব্যবহারের ভাবনা।',
    localText:
      'বাংলা ও ইংরেজি, টাকা (BDT), শ্রেণি–শাখা, বিভিন্ন শিক্ষা-কারিকুলাম ও কম ইন্টারনেট গতির বাস্তবতা—এগুলো আমাদের UX-এর গুরুত্বপূর্ণ ভিত্তি।',
    localTags: [
      'বাংলা / English',
      '৳ বাংলাদেশি টাকা',
      'Class & Section',
      'NCTB / International configuration',
      'মোবাইল ও কম ব্যান্ডউইথ',
    ],
    localNote: 'অনলাইন পেমেন্ট, এসএমএস এবং হাজিরা মেশিনের লাইভ সংযোগ পৃথক সেটআপ ও যাচাই সাপেক্ষে।',
    faqTitle: 'সাধারণ প্রশ্নের সহজ উত্তর।',
    faq: [
      [
        'প্রিভিউতে কি আসল স্কুলের তথ্য আছে?',
        'না। এখানে শুধু সফটওয়্যারের নমুনা প্রিভিউ রয়েছে; বাস্তব স্কুলের তথ্য বা আর্থিক লেনদেন দেখানো হয় না।',
      ],
      [
        'বাংলা ও ইংরেজিতে ব্যবহার করা যাবে?',
        'এই ওয়েবসাইটে ভাষা বদলানো যায়। পূর্ণ সফটওয়্যারের ভাষা, দেশ ও কারিকুলামভিত্তিক অভিজ্ঞতার কাজ পর্যায়ক্রমে যাচাই করা হচ্ছে।',
      ],
      [
        'বিকাশ বা নগদে টাকা নেওয়া যাবে?',
        'পেমেন্ট গেটওয়ে সমর্থন পরিকল্পনায় থাকতে পারে, তবে পরীক্ষিত লাইভ সংযোগের আগে অনলাইন সংগ্রহ চালু আছে বলা হবে না।',
      ],
      [
        'স্কুলের জন্য কীভাবে পরীক্ষা করব?',
        'উপরের নমুনা প্রিভিউ ও মডিউলগুলো দেখুন। স্কুল অ্যাকাউন্ট সক্রিয় হলে অনুমোদিত workspace ব্যবহার করতে পারবেন।',
      ],
    ],
    finalTitle: 'আপনার স্কুলের পরের অধ্যায়, আরও সহজ হোক।',
    finalText:
      'প্রথমে অভিজ্ঞতাটি দেখুন। তারপর আপনার স্কুলের প্রকৃত কাজের সঙ্গে মিলিয়ে সিদ্ধান্ত নিন।',
    previewLabel: 'উদাহরণস্বরূপ UI · লাইভ রেকর্ড নয়',
    workToday: 'আজকের কাজ',
    fee: 'ফি-সংক্রান্ত অনুসরণ',
    attendance: 'উপস্থিতি যাচাই',
    newApps: 'নতুন ভর্তি আবেদন',
    schedule: 'ক্লাস ও সময়সূচি',
    foot: 'স্কুল ম্যানেজমেন্ট প্ল্যাটফর্ম · বাংলাদেশে শুরু, আন্তর্জাতিক লক্ষ্যে',
  },
  en: {
    top: 'Modern, paperless operations for Schools & Madrasas',
    nav: ['Features', 'For your team', 'Questions'],
    demo: 'Institution login',
    hero: 'Schools, Alia & Qawmi-Hifz Madrasas—one unified platform.',
    lead: 'Daily attendance, fee counter with 58/80mm thermal & A5 dual receipts, separate Lillah/Zakat funds, Hifz progress, and residential boarding—built offline-first for Bangladesh.',
    primary: 'Explore the product preview',
    secondary: 'Institution login',
    note: 'The illustrative preview contains no live student or financial records.',
    ribbon: 'Replace paper registers on Day 1',
    introTitle: 'Less scattered registers. One clear workflow.',
    introText:
      'Focused workspaces for principals or Muhtamims, office staff, teachers/Ustazs, and accountants—all connected to the same institution records.',
    features: [
      [
        'School, Alia & Qawmi-Hifz modes',
        'Switch terminology (Class/Jamat, Principal/Muhtamim) and Bangla/English UI in one click.',
      ],
      [
        '30-second attendance & offline sync',
        'Record attendance and fees offline via IndexedDB with automatic sync and 1-tap WhatsApp absence alerts.',
      ],
      [
        'Thermal POS (58/80mm) & A5 receipts',
        'Fast cash counter, class-wise due list, CSV/A4 export, and toggleable thermal or A5 dual-copy receipts.',
      ],
      [
        'Lillah, Zakat & Sadaqah funds',
        'Dedicated donation ledger kept strictly separate from tuition revenue, with instant receipts.',
      ],
      [
        'Hifz ledger & residential Khuruj',
        'Track Sabaq, Sat-Sabaq, Amukhta, Para (1–30), room/bed allocations, and guardian-verified leave logs.',
      ],
      [
        'Exams, TC certificates & payslips',
        'Marks, report cards, printable Transfer & Studentship certificates, and monthly staff payslips.',
      ],
    ],
    personaTitle: 'A workspace for every role.',
    personaIntro:
      'Separate workspaces for administration, office, teachers and finance, according to their assigned access.',
    personas: [
      [
        'School leaders',
        'Admissions, dues, attendance and exception queues',
        '/admin',
        'Admin demo',
      ],
      ['Teachers', "Today's classes, attendance and assessments", '/teacher', 'Teacher demo'],
      ['School office', 'Student registration, enrolment and records', '/admissions', 'Office'],
      ['Finance staff', 'Fee collections, receipts, expenses and salary', '/finance', 'Finance'],
    ],
    localTitle: 'Built for Bangladesh. Designed to travel.',
    localText:
      'Bengali and English, BDT, class-and-section workflows, configurable curricula and low-bandwidth realities are part of the experience direction.',
    localTags: [
      'বাংলা / English',
      '৳ Bangladeshi taka',
      'Class & section',
      'NCTB / international configuration',
      'Mobile & lower bandwidth',
    ],
    localNote:
      'Online payment, SMS and biometric device connectivity require separate configuration and verification.',
    faqTitle: 'A few good questions.',
    faq: [
      [
        'Is the preview connected to real schools?',
        'No. This is an illustrative product preview, not a live school workspace or payment environment.',
      ],
      [
        'Does it support Bengali and English?',
        'You can switch this marketing experience between Bengali and English. Full product localization and curriculum support are being validated in phases.',
      ],
      [
        'Can we collect money through bKash or Nagad?',
        'Gateway connectivity may be part of the roadmap, but online collection is not presented as live without verified integration.',
      ],
      [
        'How can I explore it for my school?',
        'Explore the preview and modules above. An activated school account opens its authorized workspace.',
      ],
    ],
    finalTitle: 'A better chapter for your school.',
    finalText:
      'Explore the experience first, then assess it against the way your school actually works.',
    previewLabel: 'Illustrative UI · not live records',
    workToday: "Today's work",
    fee: 'Fee follow-up',
    attendance: 'Attendance review',
    newApps: 'Admission applications',
    schedule: 'Class timetable',
    foot: 'School Management Platform · Bangladesh-first, globally minded',
  },
} as const;

export function MarketingLanding(): ReactElement {
  const [language, setLanguage] = useState<Language>('bn');
  const t = content[language];

  return (
    <div className="sm-site" lang={language}>
      <a className="sm-skip" href="#sm-main">
        {language === 'bn' ? 'মূল কনটেন্টে যান' : 'Skip to main content'}
      </a>
      <header className="sm-site-header">
        <div className="sm-header-inner">
          <a href="/" className="sm-brand" aria-label="School Management home">
            <span className="sm-brand-logo" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span>
              School<span className="sm-brand-light">/</span>Platform
            </span>
          </a>
          <nav
            className="sm-nav"
            aria-label={language === 'bn' ? 'প্রধান নেভিগেশন' : 'Main navigation'}
          >
            <a href="#features">{t.nav[0]}</a>
            <a href="#roles">{t.nav[1]}</a>
            <a href="#questions">{t.nav[2]}</a>
          </nav>
          <div className="sm-nav-actions">
            <div className="sm-language" role="group" aria-label="Language / ভাষা">
              <button
                type="button"
                aria-pressed={language === 'bn'}
                onClick={() => setLanguage('bn')}
              >
                বাং
              </button>
              <button
                type="button"
                aria-pressed={language === 'en'}
                onClick={() => setLanguage('en')}
              >
                EN
              </button>
            </div>
            <a className="sm-nav-demo" href="/login">
              {t.demo}
              <span aria-hidden="true"> ↗</span>
            </a>
          </div>
        </div>
      </header>

      <main id="sm-main" tabIndex={-1}>
        <section className="sm-hero" aria-labelledby="sm-hero-title">
          <div className="sm-hero-copy">
            <span className="sm-edition">
              <span aria-hidden="true" className="sm-edition-dot" />
              {t.top}
            </span>
            <h1 id="sm-hero-title">{t.hero}</h1>
            <p className="sm-hero-lead">{t.lead}</p>
            <div className="sm-hero-actions">
              <a className="sm-button sm-button-primary" href="/signup">
                {language === 'bn' ? 'নতুন স্কুল নিবন্ধন' : 'Create School Account'}
                <span aria-hidden="true"> →</span>
              </a>
              {!isCapacitorNative() ? (
                <a
                  className="sm-button sm-button-secondary"
                  href={resolveAndroidApkDownloadUrl()}
                  download="ozzyl-school-android.apk"
                  rel="noopener noreferrer"
                >
                  {language === 'bn' ? 'অ্যান্ড্রয়েড অ্যাপ (APK)' : 'Download Android App (APK)'}
                  <span aria-hidden="true"> ↓</span>
                </a>
              ) : null}
              <a className="sm-button sm-button-secondary" href="#preview">
                {t.primary}
                <span aria-hidden="true"> ↘</span>
              </a>
            </div>
            <p className="sm-truth">
              <span aria-hidden="true">ⓘ</span> {t.note}
            </p>
          </div>
          <div id="preview" className="sm-hero-product" aria-label={t.previewLabel}>
            <div className="sm-product-top">
              <span className="sm-window-marks" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>School workspace</span>
              <span>Sample school</span>
            </div>
            <div className="sm-product-body">
              <aside className="sm-product-rail" aria-hidden="true">
                <strong>S</strong>
                <span className="sm-rail-active" />
                <span />
                <span />
                <span />
              </aside>
              <div className="sm-product-stage">
                <p className="sm-product-caption">{t.previewLabel}</p>
                <div className="sm-product-greeting">
                  <div>
                    <span>Sample campus</span>
                    <h2>{t.workToday}</h2>
                  </div>
                  <span className="sm-product-live">● Sample mode</span>
                </div>
                <div className="sm-product-columns">
                  <div className="sm-product-main">
                    <div className="sm-product-task">
                      <span className="sm-task-symbol sm-task-one">A</span>
                      <div>
                        <strong>{t.attendance}</strong>
                        <small>Class 7A · Example</small>
                      </div>
                      <span aria-hidden="true">↗</span>
                    </div>
                    <div className="sm-product-task">
                      <span className="sm-task-symbol sm-task-two">F</span>
                      <div>
                        <strong>{t.fee}</strong>
                        <small>৳ BDT · Example ledger</small>
                      </div>
                      <span aria-hidden="true">↗</span>
                    </div>
                    <div className="sm-product-task">
                      <span className="sm-task-symbol sm-task-three">S</span>
                      <div>
                        <strong>{t.newApps}</strong>
                        <small>Review queue · Example</small>
                      </div>
                      <span aria-hidden="true">↗</span>
                    </div>
                  </div>
                  <div className="sm-product-side">
                    <span>{t.schedule}</span>
                    <div className="sm-time">
                      <b>08:00</b>
                      <span>Morning assembly</span>
                    </div>
                    <div className="sm-time">
                      <b>09:00</b>
                      <span>Mathematics · 7A</span>
                    </div>
                    <div className="sm-time">
                      <b>10:00</b>
                      <span>Science · 7A</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="sm-feature-section" id="features" aria-labelledby="sm-feature-title">
          <div className="sm-section-heading">
            <p>{t.ribbon}</p>
            <h2 id="sm-feature-title">{t.introTitle}</h2>
            <span>{t.introText}</span>
          </div>
          <div className="sm-features">
            {t.features.map(([heading, description], index) => (
              <article key={heading} className="sm-feature">
                <span className="sm-feature-marker" aria-hidden="true">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <div>
                  <h3>{heading}</h3>
                  <p>{description}</p>
                </div>
                <span aria-hidden="true" className="sm-feature-arrow">
                  ↗
                </span>
              </article>
            ))}
          </div>
        </section>

        <section className="sm-workflow" aria-labelledby="sm-flow-title">
          <h2 id="sm-flow-title">
            {language === 'bn'
              ? 'স্কুল চালানোর প্রতিটি ধাপ, একই ধারায়'
              : 'One connected school workflow'}
          </h2>
          <ol>
            {(language === 'bn'
              ? [
                  'স্কুল সেটআপ',
                  'শিক্ষার্থী ভর্তি',
                  'দৈনিক হাজিরা',
                  'ফি ও হিসাব',
                  'পরীক্ষা ও ফল',
                  'রিপোর্ট',
                ]
              : [
                  'School setup',
                  'Admission',
                  'Attendance',
                  'Fees & accounts',
                  'Exams & results',
                  'Reports',
                ]
            ).map((step, index) => (
              <li key={step}>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <strong>{step}</strong>
              </li>
            ))}
          </ol>
        </section>
        <section className="sm-roles" id="roles" aria-labelledby="sm-roles-title">
          <div className="sm-section-heading sm-light-heading">
            <h2 id="sm-roles-title">{t.personaTitle}</h2>
            <span>{t.personaIntro}</span>
          </div>
          <div className="sm-personas">
            {t.personas.map(([label, detail, href]) => (
              <a className="sm-persona" key={href} href="/login">
                <h3>{label}</h3>
                <p>{detail}</p>
                <strong>
                  {language === 'bn'
                    ? 'স্কুল অ্যাকাউন্ট দিয়ে প্রবেশ'
                    : 'Sign in with school account'}
                  <span aria-hidden="true"> ↗</span>
                </strong>
              </a>
            ))}
          </div>
          <p className="sm-persona-disclaimer">{t.note}</p>
        </section>

        <section className="sm-local" aria-labelledby="sm-local-title">
          <div className="sm-local-copy">
            <h2 id="sm-local-title">{t.localTitle}</h2>
            <p>{t.localText}</p>
            <p className="sm-local-note">{t.localNote}</p>
          </div>
          <div className="sm-local-tags" aria-label="Localization capabilities">
            {t.localTags.map((tag) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        </section>

        <section className="sm-faq" id="questions" aria-labelledby="sm-faq-title">
          <h2 id="sm-faq-title">{t.faqTitle}</h2>
          <div className="sm-faq-list">
            {t.faq.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <span aria-hidden="true">+</span>
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="sm-final" aria-labelledby="sm-final-title">
          <h2 id="sm-final-title">{t.finalTitle}</h2>
          <p>{t.finalText}</p>
          <div className="sm-hero-actions">
            <a className="sm-button sm-button-primary" href="/signup">
              {language === 'bn' ? 'নতুন স্কুল নিবন্ধন' : 'Create School Account'}
              <span aria-hidden="true"> →</span>
            </a>
            {!isCapacitorNative() ? (
              <a
                className="sm-button sm-button-secondary"
                href={resolveAndroidApkDownloadUrl()}
                download="ozzyl-school-android.apk"
                rel="noopener noreferrer"
              >
                {language === 'bn' ? 'অ্যান্ড্রয়েড অ্যাপ ডাউনলোড (APK)' : 'Download Android APK'}
                <span aria-hidden="true"> ↓</span>
              </a>
            ) : null}
          </div>
        </section>
      </main>
      <footer className="sm-footer">
        <span>School Platform</span>
        <p>{t.foot}</p>
        <div>
          {!isCapacitorNative() ? (
            <>
              <a
                href={resolveAndroidApkDownloadUrl()}
                download="ozzyl-school-android.apk"
                rel="noopener noreferrer"
              >
                {language === 'bn' ? 'অ্যান্ড্রয়েড অ্যাপ (APK) ↓' : 'Android App (APK) ↓'}
              </a>
              {' · '}
            </>
          ) : null}
          <a href="/login">{t.demo} ↗</a>
        </div>
      </footer>
    </div>
  );
}
