import { useState } from "react";
import { buildServiceFeeTierLines, calcServiceFeeAmount } from "./serviceFee";

const SCENE_TONES = {
  sky: ["#f0f9ff", "#dbeafe"],
  mint: ["#ecfdf5", "#d1fae5"],
  amber: ["#fffbeb", "#fde68a"],
  violet: ["#f5f3ff", "#ddd6fe"]
};

function SceneFrame({ children, tone = "sky", gid }) {
  const [from, to] = SCENE_TONES[tone] || SCENE_TONES.sky;
  return (
    <svg className="quick-guide-scene" viewBox="0 0 280 168" role="img" aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={from} />
          <stop offset="100%" stopColor={to} />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="280" height="168" rx="18" fill={`url(#${gid})`} />
      {children}
    </svg>
  );
}

function SceneAccount() {
  return (
    <SceneFrame tone="sky" gid="qg-bg-account">
      <rect x="78" y="22" width="124" height="124" rx="14" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <circle cx="140" cy="58" r="16" fill="#7dd3f7" />
      <circle cx="140" cy="54" r="7" fill="#fff" />
      <path d="M126 70c3-8 25-8 28 0" fill="#fff" />
      <rect x="98" y="86" width="84" height="10" rx="5" fill="#e2e8f0" />
      <rect x="98" y="104" width="84" height="10" rx="5" fill="#e2e8f0" />
      <rect x="108" y="122" width="64" height="12" rx="6" fill="#66788d" />
      <circle cx="214" cy="40" r="16" fill="#4caf50" />
      <path d="M207 40.5l5 5 10-11" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </SceneFrame>
  );
}

function SceneProfile() {
  return (
    <SceneFrame tone="violet" gid="qg-bg-profile">
      <rect x="28" y="34" width="92" height="100" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="42" y="50" width="28" height="28" rx="6" fill="#c4b5fd" />
      <rect x="78" y="54" width="28" height="6" rx="3" fill="#cbd5e1" />
      <rect x="78" y="66" width="22" height="6" rx="3" fill="#e2e8f0" />
      <rect x="42" y="90" width="64" height="7" rx="3.5" fill="#e2e8f0" />
      <rect x="42" y="104" width="50" height="7" rx="3.5" fill="#e2e8f0" />
      <rect x="42" y="118" width="58" height="7" rx="3.5" fill="#e2e8f0" />
      <rect x="138" y="48" width="114" height="72" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="152" y="64" width="86" height="14" rx="4" fill="#66788d" />
      <rect x="152" y="86" width="40" height="8" rx="4" fill="#cbd5e1" />
      <rect x="198" y="86" width="40" height="8" rx="4" fill="#cbd5e1" />
      <circle cx="232" cy="128" r="18" fill="#7dd3f7" />
      <path d="M224 128h16M232 120v16" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </SceneFrame>
  );
}

function SceneEvent() {
  return (
    <SceneFrame tone="sky" gid="qg-bg-event">
      <rect x="54" y="28" width="172" height="116" rx="14" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="54" y="28" width="172" height="28" rx="14" fill="#66788d" />
      <rect x="54" y="42" width="172" height="14" fill="#66788d" />
      <circle cx="86" cy="42" r="4" fill="#7dd3f7" />
      <circle cx="194" cy="42" r="4" fill="#7dd3f7" />
      <rect x="74" y="70" width="22" height="18" rx="4" fill="#e2e8f0" />
      <rect x="104" y="70" width="22" height="18" rx="4" fill="#e2e8f0" />
      <rect x="134" y="70" width="22" height="18" rx="4" fill="#7dd3f7" />
      <rect x="164" y="70" width="22" height="18" rx="4" fill="#e2e8f0" />
      <rect x="74" y="96" width="22" height="18" rx="4" fill="#e2e8f0" />
      <rect x="104" y="96" width="22" height="18" rx="4" fill="#e2e8f0" />
      <rect x="134" y="96" width="22" height="18" rx="4" fill="#e2e8f0" />
      <rect x="164" y="96" width="22" height="18" rx="4" fill="#e2e8f0" />
      <circle cx="214" cy="128" r="20" fill="#4caf50" />
      <path d="M214 118v20M204 128h20" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </SceneFrame>
  );
}

function SceneFrontpage() {
  return (
    <SceneFrame tone="mint" gid="qg-bg-frontpage">
      <rect x="36" y="22" width="208" height="124" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="36" y="22" width="208" height="22" rx="12" fill="#66788d" />
      <rect x="36" y="34" width="208" height="10" fill="#66788d" />
      <circle cx="50" cy="33" r="3" fill="#fca5a5" />
      <circle cx="60" cy="33" r="3" fill="#fde68a" />
      <circle cx="70" cy="33" r="3" fill="#86efac" />
      <rect x="48" y="54" width="184" height="28" rx="6" fill="#7dd3f7" />
      <rect x="48" y="90" width="88" height="10" rx="4" fill="#cbd5e1" />
      <rect x="48" y="106" width="70" height="8" rx="4" fill="#e2e8f0" />
      <rect x="48" y="120" width="54" height="12" rx="6" fill="#66788d" />
      <rect x="148" y="90" width="36" height="42" rx="6" fill="#dbeafe" />
      <rect x="190" y="90" width="42" height="18" rx="6" fill="#bbf7d0" />
      <rect x="190" y="114" width="42" height="18" rx="6" fill="#fde68a" />
    </SceneFrame>
  );
}

function SceneTickets() {
  return (
    <SceneFrame tone="amber" gid="qg-bg-tickets">
      <g transform="translate(38 46) rotate(-8)">
        <rect x="0" y="0" width="118" height="62" rx="10" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
        <circle cx="0" cy="31" r="8" fill="#fde68a" />
        <circle cx="118" cy="31" r="8" fill="#fde68a" />
        <rect x="18" y="16" width="54" height="8" rx="4" fill="#66788d" />
        <rect x="18" y="32" width="38" height="7" rx="3.5" fill="#cbd5e1" />
        <rect x="80" y="18" width="24" height="26" rx="4" fill="#7dd3f7" />
      </g>
      <g transform="translate(118 58) rotate(7)">
        <rect x="0" y="0" width="118" height="62" rx="10" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
        <circle cx="0" cy="31" r="8" fill="#fde68a" />
        <circle cx="118" cy="31" r="8" fill="#fde68a" />
        <rect x="18" y="16" width="54" height="8" rx="4" fill="#4caf50" />
        <rect x="18" y="32" width="38" height="7" rx="3.5" fill="#cbd5e1" />
        <rect x="80" y="18" width="24" height="26" rx="4" fill="#86efac" />
      </g>
    </SceneFrame>
  );
}

function SceneShare() {
  return (
    <SceneFrame tone="sky" gid="qg-bg-share">
      <rect x="28" y="40" width="132" height="88" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="42" y="54" width="104" height="18" rx="9" fill="#e0f2fe" />
      <circle cx="54" cy="63" r="5" fill="#66788d" />
      <rect x="64" y="59" width="70" height="8" rx="4" fill="#7dd3f7" />
      <rect x="42" y="84" width="70" height="8" rx="4" fill="#cbd5e1" />
      <rect x="42" y="100" width="52" height="8" rx="4" fill="#e2e8f0" />
      <path d="M160 84h28" stroke="#64748b" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M180 70l18-16M180 98l22 8M178 98l4 22" stroke="#64748b" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="210" cy="48" r="15" fill="#66788d" />
      <circle cx="210" cy="43" r="5" fill="#fff" />
      <path d="M202 55c2.2-4 13.6-4 16 0" fill="#fff" />
      <circle cx="236" cy="92" r="15" fill="#7dd3f7" />
      <circle cx="236" cy="87" r="5" fill="#fff" />
      <path d="M228 99c2.2-4 13.6-4 16 0" fill="#fff" />
      <circle cx="198" cy="124" r="15" fill="#4caf50" />
      <circle cx="198" cy="119" r="5" fill="#fff" />
      <path d="M190 131c2.2-4 13.6-4 16 0" fill="#fff" />
    </SceneFrame>
  );
}

function SceneEventDay() {
  return (
    <SceneFrame tone="violet" gid="qg-bg-eventday">
      <rect x="96" y="22" width="88" height="124" rx="16" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="108" y="36" width="64" height="64" rx="8" fill="#f8fafc" stroke="#cbd5e1" />
      <rect x="116" y="44" width="16" height="16" fill="#334155" />
      <rect x="140" y="44" width="16" height="16" fill="#334155" />
      <rect x="116" y="68" width="16" height="16" fill="#334155" />
      <rect x="140" y="68" width="8" height="8" fill="#334155" />
      <rect x="152" y="76" width="8" height="8" fill="#334155" />
      <rect x="118" y="112" width="44" height="10" rx="5" fill="#4caf50" />
      <circle cx="58" cy="118" r="14" fill="#7dd3f7" />
      <circle cx="222" cy="118" r="14" fill="#c4b5fd" />
      <path d="M46 142c4-12 20-12 24 0M210 142c4-12 20-12 24 0" fill="#94a3b8" />
    </SceneFrame>
  );
}

function SceneStats() {
  return (
    <SceneFrame tone="sky" gid="qg-bg-stats">
      <rect x="16" y="28" width="78" height="112" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <circle cx="55" cy="78" r="26" fill="none" stroke="#e2e8f0" strokeWidth="12" />
      <path d="M55 52a26 26 0 0 1 22 40" fill="none" stroke="#4caf50" strokeWidth="12" strokeLinecap="round" />
      <path d="M77 92a26 26 0 0 1-40 8" fill="none" stroke="#7dd3f7" strokeWidth="12" strokeLinecap="round" />
      <circle cx="55" cy="78" r="12" fill="#fff" />

      <rect x="102" y="28" width="76" height="112" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="114" y="46" width="52" height="10" rx="5" fill="#c4b5fd" />
      <rect x="114" y="66" width="40" height="10" rx="5" fill="#7dd3f7" />
      <rect x="114" y="86" width="46" height="10" rx="5" fill="#66788d" />
      <rect x="114" y="106" width="28" height="10" rx="5" fill="#f59e0b" />

      <rect x="186" y="28" width="78" height="112" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="200" y="92" width="12" height="30" rx="3" fill="#7dd3f7" />
      <rect x="218" y="70" width="12" height="52" rx="3" fill="#66788d" />
      <rect x="236" y="54" width="12" height="68" rx="3" fill="#4caf50" />
    </SceneFrame>
  );
}

function SceneFees() {
  return (
    <SceneFrame tone="amber" gid="qg-bg-fees">
      <rect x="14" y="28" width="118" height="112" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <circle cx="44" cy="62" r="16" fill="#7dd3f7" />
      <circle cx="44" cy="57" r="6" fill="#fff" />
      <path d="M32 70c3-8 21-8 24 0" fill="#fff" />
      <rect x="70" y="48" width="48" height="28" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
      <path d="M78 56h18M78 64h12" stroke="#66788d" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="106" cy="62" r="8" fill="#4caf50" />
      <rect x="28" y="92" width="90" height="30" rx="8" fill="#fffbeb" stroke="#f59e0b" strokeWidth="1.8" />
      <path d="M42 107h10M47 102v10" stroke="#b45309" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="78" cy="107" r="9" fill="#f59e0b" />
      <path d="M74 107h8M78 103v8" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />

      <rect x="148" y="28" width="118" height="112" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="164" y="44" width="52" height="34" rx="6" fill="#ecfdf5" stroke="#86efac" />
      <path d="M174 55h22M174 66h14" stroke="#166534" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="236" cy="61" r="18" fill="#4caf50" />
      <circle cx="236" cy="61" r="12" fill="#ecfdf5" />
      <path d="M231 61h10M236 56v10" stroke="#166534" strokeWidth="2" strokeLinecap="round" />
      <rect x="164" y="92" width="86" height="30" rx="8" fill="#f8fafc" stroke="#e2e8f0" />
      <circle cx="186" cy="107" r="9" fill="#e2e8f0" />
      <path d="M198 107h36" stroke="#c62828" strokeWidth="2.6" strokeLinecap="round" />
    </SceneFrame>
  );
}

function SceneAnonymize() {
  return (
    <SceneFrame tone="violet" gid="qg-bg-anonymize">
      <rect x="14" y="28" width="118" height="112" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <circle cx="48" cy="68" r="16" fill="#c4b5fd" />
      <circle cx="48" cy="63" r="6" fill="#fff" />
      <path d="M36 76c3-8 21-8 24 0" fill="#fff" />
      <rect x="74" y="52" width="42" height="8" rx="4" fill="#334155" />
      <rect x="74" y="68" width="34" height="7" rx="3.5" fill="#64748b" />
      <rect x="28" y="100" width="90" height="24" rx="8" fill="#f5f3ff" stroke="#ddd6fe" />
      <rect x="40" y="109" width="66" height="7" rx="3.5" fill="#6d28d9" />

      <rect x="148" y="28" width="118" height="112" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <circle cx="176" cy="62" r="14" fill="#e2e8f0" />
      <circle cx="176" cy="58" r="5" fill="#fff" />
      <path d="M166 69c2.4-6.5 17.5-6.5 20 0" fill="#fff" />
      <path d="M164 48l24 28" stroke="#c62828" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="198" y="50" width="48" height="7" rx="3.5" fill="#cbd5e1" />
      <path d="M196 53.5h52" stroke="#c62828" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="198" y="66" width="36" height="6" rx="3" fill="#e2e8f0" />
      <path d="M196 69h40" stroke="#c62828" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="160" y="96" width="12" height="22" rx="3" fill="#7dd3f7" />
      <rect x="178" y="86" width="12" height="32" rx="3" fill="#66788d" />
      <rect x="196" y="102" width="12" height="16" rx="3" fill="#c4b5fd" />
      <rect x="222" y="88" width="28" height="32" rx="4" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.6" />
      <path d="M218 88h36" stroke="#64748b" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="230" y="82" width="12" height="6" rx="2" fill="#94a3b8" />
      <path d="M230 96v16M236 96v16M242 96v16" stroke="#94a3b8" strokeWidth="1.6" strokeLinecap="round" />
    </SceneFrame>
  );
}

function ScenePayout() {
  return (
    <SceneFrame tone="mint" gid="qg-bg-payout">
      <rect x="34" y="40" width="120" height="88" rx="12" fill="#fff" stroke="#94a3b8" strokeWidth="2" />
      <rect x="48" y="56" width="92" height="12" rx="4" fill="#66788d" />
      <rect x="48" y="78" width="60" height="8" rx="4" fill="#cbd5e1" />
      <rect x="48" y="94" width="74" height="8" rx="4" fill="#e2e8f0" />
      <rect x="48" y="110" width="40" height="8" rx="4" fill="#86efac" />
      <circle cx="196" cy="84" r="40" fill="#4caf50" />
      <circle cx="196" cy="84" r="28" fill="#ecfdf5" />
      <text x="196" y="92" textAnchor="middle" fontSize="26" fontWeight="700" fill="#166534" fontFamily="Segoe UI, sans-serif">
        kr
      </text>
    </SceneFrame>
  );
}

const QUICK_GUIDE_STEPS = [
  {
    id: "account",
    title: "Skapa konto",
    text: "På startsidan väljer du Skapa konto och anger e-post och lösenord. Kontot får abonnemanget Bas direkt, så du kan skapa event, ta emot onlinebetalning och skicka bekräftelse till deltagarna.",
    hint: "Startsidan → Skapa konto",
    Scene: SceneAccount
  },
  {
    id: "profile",
    title: "Uppdatera profilen",
    text: "Under Profil fyller du i organisationsnamn, organisationsnummer, adress och kontakt. Uppgifterna visas som säljare på kvitton. Ange också BG eller IBAN, det är dit pengarna betalas ut. Ta reda på momssatsen för biljetterna innan du skapar eventet: 6 % för kultur, idrott och nöje, 12 % för mat, dryck och logi, och 25 % för kurser, mässor och företagsevent. Vet du inte vilken sats som gäller, fråga ekonomiansvarig.",
    hint: "Menyn → Profil",
    Scene: SceneProfile
  },
  {
    id: "event",
    title: "Skapa event",
    text: "Under Hem anger du namn och datum. Namnet går inte att ändra senare. Datumet styr när anmälan stängs och när utbetalning kan begäras. Själva sidan bygger du sedan under Framsida och Eventinställningar.",
    hint: "Menyn → Hem",
    Scene: SceneEvent
  },
  {
    id: "frontpage",
    title: "Anpassa framsidan",
    text: "Här sätter du ihop sidan deltagaren möter. Lägg till beskrivning, program, frågor och svar, medverkande, partnerlogotyper, galleri, plats och kontakt. De flesta delarna kan visas eller döljas, och ordningen ändrar du med pilarna.",
    hint: "Menyn → Framsida",
    Scene: SceneFrontpage
  },
  {
    id: "tickets",
    title: "Biljetter och anmälan",
    text: "Under Eventinställningar lägger du upp biljetter med pris och valfritt antal, plus rabattkoder för just det här eventet. Utan biljetter blir det en vanlig anmälan utan betalning. I formuläret väljer du vilka uppgifter deltagaren ska fylla i.",
    hint: "Menyn → Eventinställningar",
    Scene: SceneTickets
  },
  {
    id: "share",
    title: "Publicera och dela",
    text: "När sidan är klar öppnar du förhandsgranskningen och ser den som deltagaren gör. Den adressen är länken du delar på webben, i sociala medier eller i ett utskick.",
    hint: "Förhandsgranska event",
    Scene: SceneShare
  },
  {
    id: "eventday",
    title: "När eventet pågår",
    text: "Under Bokningar ser du anmälningar, betalstatus och kan exportera listan. I dörren checkar du in med QR-kod. Den som hjälper till kan få en egen länk och pinkod, utan ditt lösenord.",
    hint: "Bokningar och QR-kod incheckning",
    Scene: SceneEventDay
  },
  {
    id: "payout",
    title: "Få din utbetalning",
    text: "När eventets slutdatum har passerat går du till Utbetalning, markerar eventet och begär utbetalning. Intäkterna räknas ihop och betalas till kontot i profilen. Därefter kan du ladda ner ett utbetalningskvitto.",
    hint: "Menyn → Utbetalning",
    Scene: ScenePayout
  }
];

function StepIcon({ id }) {
  const common = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" };
  switch (id) {
    case "account":
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="3.2" />
          <path d="M5.5 19c1.2-3.2 3.4-4.8 6.5-4.8S17.3 15.8 18.5 19" />
        </svg>
      );
    case "profile":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="14" rx="2" />
          <circle cx="9" cy="11" r="2" />
          <path d="M13 10h5M13 14h5M6.5 16.5c.6-1.4 1.6-2 2.5-2s1.9.6 2.5 2" />
        </svg>
      );
    case "event":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="15" rx="2" />
          <path d="M8 3.5v3M16 3.5v3M4 9.5h16" />
        </svg>
      );
    case "frontpage":
      return (
        <svg {...common}>
          <rect x="3.5" y="5" width="17" height="14" rx="2" />
          <path d="M3.5 9h17M8 13h8M8 16h5" />
        </svg>
      );
    case "tickets":
      return (
        <svg {...common}>
          <path d="M4 9.5A2.5 2.5 0 0 0 6.5 7H17a2 2 0 0 1 2 2v1.2a1.8 1.8 0 0 0 0 3.6V15a2 2 0 0 1-2 2H6.5A2.5 2.5 0 0 0 4 14.5z" />
          <path d="M12 8.5v7" />
        </svg>
      );
    case "share":
      return (
        <svg {...common}>
          <circle cx="6.5" cy="12" r="2.2" />
          <circle cx="17" cy="6.5" r="2.2" />
          <circle cx="17" cy="17.5" r="2.2" />
          <path d="M8.5 11l6.3-3.4M8.5 13l6.3 3.4" />
        </svg>
      );
    case "eventday":
      return (
        <svg {...common}>
          <rect x="5" y="5" width="6" height="6" rx="1" />
          <rect x="13" y="5" width="6" height="6" rx="1" />
          <rect x="5" y="13" width="6" height="6" rx="1" />
          <path d="M13 13h3v3h-3zM18 13v6M13 18h3" />
        </svg>
      );
    case "payout":
      return (
        <svg {...common}>
          <rect x="3.5" y="7" width="17" height="11" rx="2" />
          <path d="M3.5 10.5h17" />
          <circle cx="12" cy="14.2" r="1.6" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v8M9.5 10.2c.6-1 1.5-1.5 2.5-1.5 1.4 0 2.5.8 2.5 2s-1.1 2-2.5 2-2.5.8-2.5 2 1.1 2 2.5 2c1 0 1.9-.5 2.5-1.5" />
        </svg>
      );
  }
}

function HorizontalArrow({ left = false }) {
  return (
    <svg viewBox="0 0 72 32">
      <path
        d={left ? "M68 16H24" : "M4 16h44"}
        fill="none"
        stroke="currentColor"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <path d={left ? "M30 4 4 16l26 12z" : "M42 4l26 12-26 12z"} fill="currentColor" />
    </svg>
  );
}

function DownArrowMark() {
  return (
    <svg viewBox="0 0 36 64">
      <path d="M18 4v34" fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round" />
      <path d="M4 32l14 26 14-26z" fill="currentColor" />
    </svg>
  );
}

function FlowArrow({ variant }) {
  if (variant === "turn-right" || variant === "turn-left") {
    const side = variant === "turn-left" ? "quick-guide-arrow--down-left" : "quick-guide-arrow--down-right";
    return (
      <div className={`quick-guide-arrow quick-guide-arrow--down ${side}`} aria-hidden="true">
        <DownArrowMark />
      </div>
    );
  }
  if (variant === "left") {
    return (
      <div className="quick-guide-arrow quick-guide-arrow--h quick-guide-arrow--left" aria-hidden="true">
        <HorizontalArrow left />
      </div>
    );
  }
  if (variant === "down") {
    return (
      <div className="quick-guide-arrow quick-guide-arrow--v" aria-hidden="true">
        <DownArrowMark />
      </div>
    );
  }
  return (
    <div className="quick-guide-arrow quick-guide-arrow--h" aria-hidden="true">
      <HorizontalArrow />
    </div>
  );
}

function JourneyArrow() {
  return (
    <span className="quick-guide-journey-arrow" aria-hidden="true">
      <svg viewBox="0 0 28 16">
        <path d="M2 8h18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M16 3l8 5-8 5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

const roundMoney = (value) => Math.round(value * 100) / 100;

function formatKr(value) {
  return `${value.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr`;
}

function parseTicketCount(value) {
  const normalized = String(value).trim().replace(/\s/g, "");
  if (!/^\d+$/.test(normalized)) return null;
  const count = Number(normalized);
  if (!Number.isInteger(count) || count < 1) return null;
  return count;
}

function parseTicketPrice(value) {
  const normalized = String(value).trim().replace(/\s/g, "").replace(",", ".");
  if (!normalized) return null;
  const price = Number(normalized);
  if (!Number.isFinite(price) || price < 0) return null;
  return roundMoney(price);
}

function payoutFeeInclVat(payoutFee) {
  const amount = Number(payoutFee?.amount);
  const vatRate = Number(payoutFee?.vatRate);
  const excl = Number.isFinite(amount) ? amount : 45;
  const vat = Number.isFinite(vatRate) ? vatRate : 25;
  const inclValue = Number(payoutFee?.amountInclVat);
  return Number.isFinite(inclValue) ? inclValue : roundMoney(excl * (1 + vat / 100));
}

function CalculatorPerson({ role }) {
  const visitor = role === "visitor";
  return (
    <svg className="quick-guide-calculator-person-art" viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="34" r="16" fill={visitor ? "#7dd3f7" : "#66788d"} />
      <circle cx="60" cy="30" r="6.5" fill="#fff" />
      <path d="M46 46c3.2-8 24.8-8 28 0" fill="#fff" />
      <path
        d="M34 78c4-18 16-26 26-26s22 8 26 26"
        fill={visitor ? "#bae6fd" : "#cbd5e1"}
      />
      {visitor ? (
        <>
          <rect x="38" y="84" width="44" height="24" rx="6" fill="#fff" stroke="#66788d" strokeWidth="2" />
          <path d="M48 84v24" stroke="#7dd3f7" strokeWidth="2" strokeDasharray="3 3" />
        </>
      ) : (
        <>
          <circle cx="60" cy="96" r="16" fill="#4caf50" />
          <circle cx="60" cy="96" r="10" fill="#ecfdf5" />
        </>
      )}
    </svg>
  );
}

function PriceCalculator({ serviceFeeTiers, payoutFee, ticketPriceCap = null }) {
  const [ticketCount, setTicketCount] = useState("");
  const [ticketPrice, setTicketPrice] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const calculate = (event) => {
    event.preventDefault();
    const count = parseTicketCount(ticketCount);
    const price = parseTicketPrice(ticketPrice);
    if (count == null || price == null) {
      setResult(null);
      setError("Ange antal biljetter och pris per biljett.");
      return;
    }
    if (!Array.isArray(serviceFeeTiers) || serviceFeeTiers.length === 0 || !payoutFee || !ticketPriceCap?.loaded) {
      setResult(null);
      setError("Avgifterna hämtas. Försök igen om en stund.");
      return;
    }
    const maxPrice = ticketPriceCap.maxAmount;
    if (maxPrice != null && Math.round(price) > maxPrice) {
      setResult(null);
      setError(`Biljettpriset får högst vara ${maxPrice.toLocaleString("sv-SE")} kr.`);
      return;
    }
    const ticketTotal = roundMoney(count * price);
    const serviceFeeEach = price > 0 ? calcServiceFeeAmount(price, serviceFeeTiers) : 0;
    const serviceFee = roundMoney(serviceFeeEach * count);
    const standardFee = payoutFeeInclVat(payoutFee);
    const payoutFeeAmount = ticketTotal > 0 ? roundMoney(Math.min(standardFee, ticketTotal)) : 0;
    setError("");
    setResult({
      count,
      price,
      ticketTotal,
      serviceFee,
      participantTotal: roundMoney(ticketTotal + serviceFee),
      payoutFee: payoutFeeAmount,
      paidOut: roundMoney(ticketTotal - payoutFeeAmount)
    });
  };

  return (
    <section id="snabbguide-priskalkylator" className="quick-guide-calculator">
      <h3>Priskalkulator</h3>
      <p>
        Fyll i antal biljetter och pris per biljett. Serviceavgiften räknas på priset per biljett och multipliceras med
        antalet. Avgiften betalas av deltagaren. Vid slututbetalning dras utbetalningsavgiften en gång från
        biljettintäkterna.
      </p>
      <div className="quick-guide-calculator-scene">
        <div className="quick-guide-calculator-side">
          <CalculatorPerson role="visitor" />
          <strong>Deltagare</strong>
          {result ? (
            <dl>
              <div>
                <dt>Biljettpris</dt>
                <dd>{formatKr(result.ticketTotal)}</dd>
              </div>
              <div className="quick-guide-calculator-fee">
                <dt>Serviceavgift</dt>
                <span className="quick-guide-calculator-count">
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="8" cy="4.2" r="2.3" fill="#7dd3f7" />
                    <path d="M3.2 13.2c.5-3 2.2-4.4 4.8-4.4s4.3 1.4 4.8 4.4" fill="#7dd3f7" />
                  </svg>
                  x{result.count}
                </span>
                <dd>{formatKr(result.serviceFee)}</dd>
              </div>
              <div>
                <dt>Att betala</dt>
                <dd>{formatKr(result.participantTotal)}</dd>
              </div>
            </dl>
          ) : null}
        </div>
        <form className="quick-guide-calculator-form" onSubmit={calculate}>
          <label>
            Antal biljetter
            <input
              type="text"
              inputMode="numeric"
              value={ticketCount}
              onChange={(event) => setTicketCount(event.target.value)}
              autoComplete="off"
            />
          </label>
          <label>
            Pris per biljett
            <input
              type="text"
              inputMode="decimal"
              value={ticketPrice}
              onChange={(event) => setTicketPrice(event.target.value)}
              autoComplete="off"
            />
            {ticketPriceCap?.loaded && ticketPriceCap.maxAmount != null ? (
              <span className="quick-guide-calculator-cap">
                Högsta tillåtna biljettpris är {ticketPriceCap.maxAmount.toLocaleString("sv-SE")} kr.
              </span>
            ) : null}
          </label>
          <button type="submit">Räkna ut kostnader</button>
          {error ? <p className="quick-guide-calculator-error">{error}</p> : null}
        </form>
        <div className="quick-guide-calculator-side">
          <CalculatorPerson role="organizer" />
          <strong>Arrangör</strong>
          {result ? (
            <dl>
              <div>
                <dt>Utbetalningsavgift</dt>
                <dd>{formatKr(result.payoutFee)}</dd>
              </div>
              <div>
                <dt>Betalas ut</dt>
                <dd>{formatKr(result.paidOut)}</dd>
              </div>
            </dl>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function payoutStepText(payoutFee) {
  const amount = Number(payoutFee?.amount);
  const vatRate = Number(payoutFee?.vatRate);
  const excl = Number.isFinite(amount) ? amount : 45;
  const vat = Number.isFinite(vatRate) ? vatRate : 25;
  const inclValue = Number(payoutFee?.amountInclVat);
  const incl = Number.isFinite(inclValue) ? inclValue : Math.round(excl * (1 + vat / 100) * 100) / 100;
  return (
    <>
      När eventets slutdatum har passerat går du till Utbetalning, markerar eventet och begär utbetalning. Intäkterna
      räknas ihop och betalas till kontot i profilen. Därefter kan du ladda ner ett utbetalningskvitto. Vid
      slututbetalning dras en avgift på{" "}
      <strong>{excl.toLocaleString("sv-SE")} kr exkl. moms</strong> plus {vat} % moms (totalt{" "}
      <strong>
        {incl.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr inkl. moms
      </strong>
      ) per utbetalningsbegäran.
    </>
  );
}

function StepCard({ step, index }) {
  const Scene = step.Scene;
  return (
    <article className="quick-guide-card">
      <div className="quick-guide-card-media">
        <Scene />
        <span className="quick-guide-step-badge">{index + 1}</span>
      </div>
      <div className="quick-guide-card-body">
        <div className="quick-guide-card-heading">
          <span className="quick-guide-card-icon">
            <StepIcon id={step.id} />
          </span>
          <h3>{step.title}</h3>
        </div>
        <p>{step.text}</p>
        <p className="quick-guide-card-hint">{step.hint}</p>
      </div>
    </article>
  );
}

export function HelpQuickGuide({
  onBack,
  serviceFeeLines = [],
  serviceFeeTiers = [],
  payoutFee = null,
  ticketPriceCap = null
}) {
  const displayedServiceFeeLines =
    Array.isArray(serviceFeeTiers) && serviceFeeTiers.length > 0
      ? buildServiceFeeTierLines(
          serviceFeeTiers,
          ticketPriceCap?.loaded ? ticketPriceCap.maxAmount : null
        )
      : serviceFeeLines;
  const rows = [];
  for (let i = 0; i < QUICK_GUIDE_STEPS.length; i += 2) {
    rows.push(QUICK_GUIDE_STEPS.slice(i, i + 2));
  }

  return (
    <div className="quick-guide">
      {onBack ? (
        <button type="button" className="quick-guide-back" onClick={onBack}>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M19 12H5M11 6l-6 6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Tillbaka
        </button>
      ) : null}
      <header className="quick-guide-hero">
        <p className="quick-guide-kicker">Snabbguide</p>
        <div className="quick-guide-tools">
          <button
            type="button"
            className="quick-guide-calc-jump"
            onClick={() =>
              document.getElementById("snabbguide-priskalkylator")?.scrollIntoView({ behavior: "smooth", block: "start" })
            }
          >
            <strong>Priskalkulator</strong>
            <span>Räknar ut alla kostnader</span>
          </button>
          <a
            className="quick-guide-example"
            href="https://www.kyrkevent.se/e/kyrkokonsert-gqarszlxozheaqdilvcx"
            target="_blank"
            rel="noreferrer"
          >
            <svg className="quick-guide-example-icon" viewBox="0 0 48 48" aria-hidden="true">
              <circle cx="24" cy="24" r="22" fill="#f0f9ff" stroke="#7dd3f7" strokeWidth="2" />
              <path
                d="M12 18h16.5c1.4 0 2.5 1.1 2.5 2.5v1.2a2.2 2.2 0 0 0 0 4.1v1.2c0 1.4-1.1 2.5-2.5 2.5H12c-1.4 0-2.5-1.1-2.5-2.5v-1.2a2.2 2.2 0 0 0 0-4.1v-1.2C9.5 19.1 10.6 18 12 18z"
                fill="#66788d"
              />
              <path d="M18.5 21.2v6.6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeDasharray="2 2.1" />
              <path d="M31 9.5l1.7 3.4 3.7.5-2.7 2.6.6 3.7-3.3-1.8-3.3 1.8.6-3.7-2.7-2.6 3.7-.5z" fill="#f59e0b" />
              <circle cx="35" cy="34" r="8" fill="#4caf50" />
              <path d="M31.6 34h6.2M34.6 31.2l3.2 2.8-3.2 2.8" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>
              <strong>Exempel</strong>
              Så här kan en färdig anmälningssida se ut för deltagaren: Kyrkokonsert.
            </span>
          </a>
          <div className="quick-guide-help-note">
            <span className="quick-guide-help-sample" aria-hidden="true">
              <svg className="help-glyph" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
                <path
                  d="M9.55 9.35c.25-1.55 1.4-2.45 2.7-2.45 1.55 0 2.7 1.05 2.7 2.5 0 1.25-.7 1.9-1.7 2.5-.85.5-1.15 1.05-1.15 1.9"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
                <circle cx="12.1" cy="16.55" r="1.05" fill="currentColor" />
              </svg>
              <span>Hjälp</span>
            </span>
            <p>Använd hjälpfunktionen i respektive meny för beskrivning av de olika funktionerna.</p>
          </div>
        </div>
        <h2>Från Skapa konto till Utbetalning</h2>
        <p className="muted">
          Följ pilarna från första kontot till utbetalningen. Varje steg visar var i menyn du gör det, och vad som
          händer för dig och för deltagaren.
        </p>
      </header>

      <nav className="quick-guide-journey" aria-label="Stegen i snabbguiden">
        {QUICK_GUIDE_STEPS.map((step, index) => (
          <div key={step.id} className="quick-guide-journey-item">
            <button
              type="button"
              className="quick-guide-journey-link"
              onClick={() => document.getElementById(`snabbguide-${step.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })}
            >
              <span className="quick-guide-journey-icon">
                <StepIcon id={step.id} />
              </span>
              <span className="quick-guide-journey-label">{step.title}</span>
            </button>
            {index < QUICK_GUIDE_STEPS.length - 1 ? <JourneyArrow /> : null}
          </div>
        ))}
      </nav>

      <div className="quick-guide-flow">
        {rows.map((row, rowIndex) => {
          const reverse = rowIndex % 2 === 1;
          const first = row[0];
          const second = row[1];
          const firstIndex = rowIndex * 2;
          const secondIndex = firstIndex + 1;
          const isLastRow = rowIndex === rows.length - 1;
          return (
            <div key={first.id} className={`quick-guide-row${reverse ? " is-reverse" : ""}`}>
              <div id={`snabbguide-${first.id}`} className="quick-guide-slot quick-guide-slot--first">
                <StepCard step={first.id === "payout" ? { ...first, text: payoutStepText(payoutFee) } : first} index={firstIndex} />
                {second || !isLastRow ? <FlowArrow variant="down" /> : null}
              </div>
              {second ? (
                <>
                  <FlowArrow variant={reverse ? "left" : "right"} />
                  <div id={`snabbguide-${second.id}`} className="quick-guide-slot quick-guide-slot--second">
                    <StepCard step={second.id === "payout" ? { ...second, text: payoutStepText(payoutFee) } : second} index={secondIndex} />
                    {!isLastRow ? <FlowArrow variant="down" /> : null}
                  </div>
                </>
              ) : (
                <div className="quick-guide-slot quick-guide-slot--empty" />
              )}
              {!isLastRow ? <FlowArrow variant={reverse ? "turn-left" : "turn-right"} /> : null}
            </div>
          );
        })}
      </div>

      <aside className="quick-guide-reference">
        <section className="quick-guide-reference-box">
          <SceneStats />
          <div>
          <h3>Statistik</h3>
          <p>
            Egen flik till höger om Eventinställningar, med underflikarna Biljettval, Formulärsvar och Besökare.
          </p>
          <ul>
            <li>
              <strong>Biljettval</strong> – här ser du antal betalande online, gratisbiljetter, totalt antal och totala
              intäkter online. Finns manuella bokningar visas de separat. Momssatsen står också här. Varje ruta har en
              informationsknapp som förklarar vad siffran betyder. Biljettstatistik visar hur de bekräftade biljetterna
              fördelar sig per typ. Makulerade och helt återbetalda biljetter räknas inte. Under Incheckning ser du hur
              många biljetter som är incheckade.
            </li>
            <li>
              <strong>Formulärsvar</strong> – här sammanställs svar på kryssrutor, flervalsfält, rullgardinsmenyer och
              radioknappar. Alla anmälningar räknas, oberoende av datumfiltret under Besökare. Makulerade anmälningar
              räknas inte. Procenten är andel av anmälningarna. Vid flerval kan en person räknas i flera alternativ, så
              procenten kan tillsammans bli mer än 100. Du kan exportera sammanställningen som PDF.
            </li>
            <li>
              <strong>Besökare</strong> – här ser du besök på eventsidan. Du kan välja 7 dagar, 30 dagar, 90 dagar eller
              ett eget datumintervall, och filtrera på enhet och trafikkälla. Unika besökare räknas per webbläsare och
              dag. En siduppdatering ökar antalet sidvisningar men inte antalet unika besökare. Klicka på en dag i
              diagrammet för att se timmarna. Sidan visar också vilka sektioner besökarna tittar på, ungefärlig plats,
              enhet, trafikkälla samt klick på partnerloggor och ikoner för sociala medier. Du kan generera en rapport i
              PDF. Biljetter och formulärsvar följer inte det här datumfiltret.
            </li>
          </ul>
          </div>
        </section>
        <section className="quick-guide-reference-box">
          <SceneFees />
          <div>
          <h3>Avgifter i biljett- och betalprocessen</h3>
          <ul>
            <li>
              <strong>Biljettpris</strong> – det pris du anger på biljetten är det pris som deltagaren utgår från innan
              eventuella avgifter läggs till.
            </li>
            <li>
              <strong>Serviceavgift</strong> – vid onlinebetalning tas en serviceavgift ut per beställning (efter
              eventuell rabatt). Avgiften betalas av deltagaren och ingår inte i din utbetalning. Nivåerna baseras på
              biljettbeloppet:
              {displayedServiceFeeLines.length > 0 ? (
                <ul>
                  {displayedServiceFeeLines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
              Vid flera biljetter i samma beställning baseras avgiften på det totala biljettbeloppet efter rabatt.
              Avgiften visas tydligt för deltagaren på betalningssidan och i kvittot.
            </li>
            <li>
              <strong>Sammanställning</strong> – i betalningsbekräftelsen (och kvittot på e-post) ser deltagaren
              uppdelning mellan biljettbelopp, serviceavgift, eventuell rabatt, moms och totalbelopp.
            </li>
          </ul>
          </div>
        </section>
        <section className="quick-guide-reference-box">
          <SceneAnonymize />
          <div>
          <h3>Anonymisering av bokningar och GDPR</h3>
          <p className="muted">
            GDPR (EU:s dataskyddsförordning) styr hur personuppgifter får behandlas. Plattformen följer principer om
            minimering, lagringsbegränsning och rätt till radering. Här beskrivs vad deltagare och arrangör godkänner
            samt vilka åtgärder som finns.
          </p>
          <ul>
            <li>
              <strong>Vad deltagaren (köparen) godkänner</strong> – vid bokning accepterar deltagaren att sina
              uppgifter (namn, e-post, telefon m.m.) används för att hantera anmälan, betalning, kvitto och eventuell
              kommunikation kring eventet. Uppgifterna lagras så länge det behövs för dessa ändamål och enligt
              plattformens rutiner (inklusive anonymisering efter utbetalning).
            </li>
            <li>
              <strong>Vad arrangören (admin) godkänner</strong> – som arrangör ansvarar du för att behandla
              deltagarnas personuppgifter lagligt och transparent. Du ska endast använda uppgifterna för att
              genomföra eventet och utbetalning, och följa riktlinjerna för anonymisering så att uppgifter inte
              behålls längre än nödvändigt.
            </li>
            <li>
              <strong>GDPR-principer och åtgärder</strong> – minimering (endast nödvändiga uppgifter),
              lagringsbegränsning (uppgifter tas bort eller anonymiseras när de inte längre behövs), och rätt till
              radering respekteras. Anonymisering är en åtgärd som gör att personuppgifter ersätts eller tas bort så
              att personen inte kan identifieras, medan aggregerad statistik (antal bokningar, belopp) fortfarande kan
              användas för redovisning.
            </li>
            <li>
              <strong>När sker anonymisering?</strong> – anonymisering sker som rutinåtgärd tidigast 60 dagar efter
              eventets slutdatum och efter att relevanta utbetalningar är genomförda.
            </li>
            <li>
              <strong>Vad innebär anonymisering i systemet?</strong> – personuppgifter som namn, e-post m.m. tas bort
              eller ersätts så att individen inte längre kan identifieras. Summerad statistik (antal, belopp) kan
              fortfarande användas.
            </li>
          </ul>
          </div>
        </section>
      </aside>
      <PriceCalculator serviceFeeTiers={serviceFeeTiers} payoutFee={payoutFee} ticketPriceCap={ticketPriceCap} />
    </div>
  );
}
