/**
 * Comprehensive Demo Madrasa Seeder
 * Creates a complete, realistic demo madrasa ("জামিয়া ইসলামিয়া দারুল উলুম (ডেমো)")
 * with 50 students (all with images), 12 staff/teachers (all with images),
 * 38 parents (all with images), 5 classes, 6 sections, 25 subjects, routines,
 * exams, schedules, grades, 500 results, attendance, fees, accounts,
 * boarding, transport, hifz, library, homework, and public portal settings.
 *
 * Safe & idempotent: Only cleans up and recreates the "jamia-darul-ulum-demo" tenant.
 * Never touches existing madrasas (MSM0001, MSM0002, etc.).
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const { ObjectId } = require("mongodb");
const mongoConnect = require("../services/mongo-connect");
const authService = require("../services/auth.service");
const { getNextMadrasaCode, ensureAllMadrasaCodes } = require("../services/madrasaCode.service");
const {
  syncStudentBoardingFromAdmission,
  ensureDefaultSchedules,
} = require("../routes/boarding/v1/helpers");
const { syncStudentTransportFromAdmission } = require("../routes/transport/v1/helpers");

const DEMO_SLUG = "jamia-darul-ulum-demo";
const DEMO_ADMIN_EMAIL = "jamia.demo@madrasasheba.com";
const DEMO_ADMIN_USERNAME = "jamia_demo_admin";

/* ============================================================================
   BESPOKE SVG PORTRAIT GENERATOR (Crisp Base64 SVG Portraits, Zero Broken Links)
   ============================================================================ */

const SKIN_TONES = ["#F3C6A5", "#E8B48E", "#DC9F73", "#CC8B5E", "#F6D0B4", "#DFA67B"];
const BG_PALETTES = [
  ["#0F5132", "#198754"],
  ["#123628", "#1C7D5A"],
  ["#1E3A5F", "#2B5B84"],
  ["#3B2F63", "#5A4896"],
  ["#7C4D12", "#B57922"],
  ["#134E4A", "#0F766E"],
  ["#374151", "#4B5563"],
  ["#4A2545", "#7B3E73"],
];
const MALE_OUTFIT_COLORS = ["#FFFFFF", "#F4F1EA", "#1C7D5A", "#1E3A5F", "#334155", "#6B4226", "#0F766E", "#4338CA"];
const TUPI_COLORS = ["#FFFFFF", "#F8F5EE", "#123628", "#1E293B", "#D97706", "#065F46"];
const HIJAB_COLORS = ["#1C7D5A", "#7C2D12", "#312E81", "#831843", "#0F766E", "#1E3A5F", "#6D28D9", "#B45309"];
const BEARD_COLORS = ["#1F2937", "#111827", "#374151", "#4B5563", "#9CA3AF"];

function svgToDataUri(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

function generatePortraitSvg({ seed, category, labelInitials = "" }) {
  // category: "student_male" | "student_female" | "teacher_male" | "teacher_female" | "father" | "mother"
  const skin = SKIN_TONES[seed % SKIN_TONES.length];
  const skinShadow = "#B97A52";
  const [bg1, bg2] = BG_PALETTES[(seed * 3) % BG_PALETTES.length];
  const outfit = MALE_OUTFIT_COLORS[(seed * 5) % MALE_OUTFIT_COLORS.length];
  const outfitTrim = outfit === "#FFFFFF" || outfit === "#F4F1EA" ? "#1C7D5A" : "#EAB33C";
  const tupi = TUPI_COLORS[(seed * 7) % TUPI_COLORS.length];
  const hijab = HIJAB_COLORS[(seed * 5) % HIJAB_COLORS.length];
  const hijabInner = "#F8FAFC";
  const beardColor = category === "teacher_male" && seed % 4 === 0 ? "#D1D5DB" : BEARD_COLORS[seed % BEARD_COLORS.length];

  const isFemale = category === "student_female" || category === "teacher_female" || category === "mother";
  const isAdult = category === "teacher_male" || category === "teacher_female" || category === "father" || category === "mother";
  const hasGlasses = (category === "teacher_male" && seed % 2 === 0) || (category === "student_male" && seed % 7 === 0) || (category === "father" && seed % 3 === 0);
  const hasWaistcoat = category === "teacher_male" || (category === "father" && seed % 2 === 0);
  const hasPagri = category === "teacher_male" && seed % 3 === 0;
  const smileType = seed % 3; // 0: warm smile, 1: gentle grin, 2: calm serene

  const faceWidth = isAdult ? 36 : 33;
  const faceHeight = isAdult ? 42 : 39;

  // Mouth path
  let mouthPath = `<path d="M90 120 Q100 128 110 120" fill="none" stroke="#8C4A32" stroke-width="2.6" stroke-linecap="round"/>`;
  if (smileType === 1) {
    mouthPath = `<path d="M90 119 Q100 129 110 119 Z" fill="#FFFFFF" stroke="#8C4A32" stroke-width="1.8"/>`;
  } else if (smileType === 2) {
    mouthPath = `<path d="M92 121 Q100 125 108 121" fill="none" stroke="#8C4A32" stroke-width="2.4" stroke-linecap="round"/>`;
  }

  // Beard for male adults
  let beardSvg = "";
  if (!isFemale && isAdult) {
    if (category === "teacher_male") {
      beardSvg = `
        <path d="M65 102 Q64 138 100 148 Q136 138 135 102 Q132 118 117 123 Q100 128 83 123 Q68 118 65 102 Z" fill="${beardColor}" opacity="0.95"/>
        <path d="M88 116 Q100 113 112 116" fill="none" stroke="${beardColor}" stroke-width="3" stroke-linecap="round" opacity="0.9"/>
      `;
    } else {
      beardSvg = `
        <path d="M67 107 Q68 135 100 142 Q132 135 133 107 Q128 122 100 126 Q72 122 67 107 Z" fill="${beardColor}" opacity="0.9"/>
      `;
    }
  }

  // Glasses
  const glassesSvg = hasGlasses
    ? `
      <rect x="75" y="88" width="20" height="14" rx="4" fill="none" stroke="#1E293B" stroke-width="2.2"/>
      <rect x="105" y="88" width="20" height="14" rx="4" fill="none" stroke="#1E293B" stroke-width="2.2"/>
      <line x1="95" y1="94" x2="105" y2="94" stroke="#1E293B" stroke-width="2.2"/>
      <line x1="66" y1="93" x2="75" y2="93" stroke="#1E293B" stroke-width="1.8"/>
      <line x1="125" y1="93" x2="134" y2="93" stroke="#1E293B" stroke-width="1.8"/>
    `
    : "";

  // Headwear / Hair
  let headSvg = "";
  if (isFemale) {
    headSvg = `
      <!-- Outer Hijab -->
      <path d="M52 105 C50 56, 75 40, 100 40 C125 40, 150 56, 148 105 C148 138, 134 158, 126 172 L74 172 C66 158, 52 138, 52 105 Z" fill="${hijab}"/>
      <!-- Hijab Drape Fold -->
      <path d="M58 122 Q100 154 142 122 L145 166 Q100 182 55 166 Z" fill="${hijab}" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
      <!-- Inner Cap -->
      <path d="M64 88 C66 56, 134 56, 136 88 C120 74, 80 74, 64 88 Z" fill="${hijabInner}" opacity="0.92"/>
      <!-- Hijab Pin -->
      <circle cx="100" cy="144" r="3" fill="#EAB33C"/>
    `;
  } else {
    headSvg = `
      <!-- Hair -->
      <path d="M63 92 C63 58, 137 58, 137 92 C130 76, 70 76, 63 92 Z" fill="#1F2937"/>
      <!-- Tupi / Skullcap -->
      <path d="M65 76 C67 45, 133 45, 135 76 Z" fill="${tupi}" stroke="rgba(0,0,0,0.12)" stroke-width="1"/>
      <path d="M66 73 Q100 78 134 73" fill="none" stroke="${tupi === "#FFFFFF" || tupi === "#F8F5EE" ? "#1C7D5A" : "#EAB33C"}" stroke-width="2.5" stroke-dasharray="4 3"/>
      ${
        hasPagri
          ? `<path d="M58 66 Q100 48 142 66 Q140 78 100 74 Q60 78 58 66 Z" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
             <path d="M62 62 Q100 52 138 62" fill="none" stroke="#CBD5E1" stroke-width="2"/>`
          : ""
      }
    `;
  }

  // Body & Outfit
  let bodySvg = "";
  if (isFemale) {
    bodySvg = `
      <path d="M40 200 C42 162, 65 148, 100 148 C135 148, 158 162, 160 200 Z" fill="${hijab}"/>
      <path d="M64 154 Q100 185 136 154 L144 200 L56 200 Z" fill="${hijab}" opacity="0.88"/>
      <path d="M74 156 Q100 176 126 156" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="2"/>
    `;
  } else {
    bodySvg = `
      <!-- Neck -->
      <rect x="88" y="132" width="24" height="24" rx="8" fill="${skin}"/>
      <path d="M88 138 Q100 145 112 138" fill="${skinShadow}" opacity="0.3"/>
      <!-- Panjabi / Kurta -->
      <path d="M36 200 C40 160, 66 146, 100 146 C134 146, 160 160, 164 200 Z" fill="${outfit}"/>
      <!-- Collar & Placket -->
      <path d="M84 146 L100 160 L116 146" fill="none" stroke="${outfitTrim}" stroke-width="3" stroke-linejoin="round"/>
      <line x1="100" y1="160" x2="100" y2="195" stroke="${outfitTrim}" stroke-width="2.5"/>
      <circle cx="100" cy="170" r="2" fill="${outfitTrim}"/>
      <circle cx="100" cy="182" r="2" fill="${outfitTrim}"/>
      ${
        hasWaistcoat
          ? `<path d="M54 154 L84 148 L92 200 L42 200 Z" fill="#1E293B" opacity="0.92"/>
             <path d="M146 154 L116 148 L108 200 L158 200 Z" fill="#1E293B" opacity="0.92"/>`
          : ""
      }
    `;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <defs>
    <linearGradient id="bg_${seed}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
  </defs>
  <rect width="200" height="200" fill="url(#bg_${seed})"/>
  <!-- Subtle Islamic Arch Backdrop -->
  <path d="M30 200 L30 92 Q30 35 100 20 Q170 35 170 92 L170 200 Z" fill="rgba(255,255,255,0.08)"/>
  <circle cx="100" cy="100" r="82" fill="none" stroke="rgba(234,179,60,0.22)" stroke-width="1.5"/>
  ${bodySvg}
  ${isFemale ? "" : `<circle cx="62" cy="100" r="7" fill="${skin}"/><circle cx="138" cy="100" r="7" fill="${skin}"/>`}
  <!-- Face -->
  <ellipse cx="100" cy="98" rx="${faceWidth}" ry="${faceHeight}" fill="${skin}"/>
  ${isFemale ? "" : beardSvg}
  <!-- Eyebrows -->
  <path d="M77 86 Q85 82 92 85" fill="none" stroke="#2D1E17" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M108 85 Q115 82 123 86" fill="none" stroke="#2D1E17" stroke-width="2.4" stroke-linecap="round"/>
  <!-- Eyes -->
  <ellipse cx="85" cy="95" rx="4" ry="4.4" fill="#1F2937"/>
  <ellipse cx="115" cy="95" rx="4" ry="4.4" fill="#1F2937"/>
  <circle cx="86.3" cy="93.5" r="1.4" fill="#FFFFFF"/>
  <circle cx="116.3" cy="93.5" r="1.4" fill="#FFFFFF"/>
  <!-- Nose -->
  <path d="M100 94 L97 107 Q100 110 104 107" fill="none" stroke="${skinShadow}" stroke-width="2" stroke-linecap="round"/>
  ${!isAdult ? `<ellipse cx="76" cy="109" rx="5" ry="2.8" fill="#F43F5E" opacity="0.18"/><ellipse cx="124" cy="109" rx="5" ry="2.8" fill="#F43F5E" opacity="0.18"/>` : ""}
  ${mouthPath}
  ${glassesSvg}
  ${headSvg}
  ${labelInitials ? `<!-- ${labelInitials} -->` : ""}
</svg>`;

  return svgToDataUri(svg);
}

function generateMadrasaLogoSvg() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
  <defs>
    <linearGradient id="lg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#123628"/>
      <stop offset="100%" stop-color="#1C7D5A"/>
    </linearGradient>
  </defs>
  <rect width="200" height="200" rx="40" fill="url(#lg)"/>
  <circle cx="100" cy="100" r="82" fill="none" stroke="#EAB33C" stroke-width="4"/>
  <circle cx="100" cy="100" r="72" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="1.5"/>
  <!-- Dome & Minarets -->
  <path d="M62 124 L62 96 Q62 66 100 48 Q138 66 138 96 L138 124 Z" fill="#FFFFFF" opacity="0.95"/>
  <path d="M100 32 L100 48" stroke="#EAB33C" stroke-width="4" stroke-linecap="round"/>
  <path d="M93 37 A8 8 0 1 0 107 37 A6 6 0 1 1 93 37 Z" fill="#EAB33C"/>
  <!-- Open Quran / Book -->
  <path d="M52 132 Q76 122 100 134 Q124 122 148 132 L144 158 Q122 148 100 160 Q78 148 56 158 Z" fill="#EAB33C"/>
  <line x1="100" y1="134" x2="100" y2="160" stroke="#123628" stroke-width="3"/>
</svg>`;
  return svgToDataUri(svg);
}

/* ============================================================================
   REALISTIC BANGLADESHI MADRASA DATA POOLS
   ============================================================================ */

const MALE_STUDENT_NAMES = [
  "মুহাম্মদ আব্দুল্লাহ আল মামুন",
  "মোঃ আবদুর রহমান",
  "তানভীর হাসান সাকিব",
  "মুহাম্মদ ইয়াসিন আরাফাত",
  "আবু বকর সিদ্দিক",
  "মুহাম্মদ ওমর ফারুক",
  "মোঃ উসমান গনি",
  "হোসাইন আহমেদ",
  "মুহাম্মদ জাকারিয়া",
  "সাফওয়ান বিন সাঈদ",
  "মোঃ তালহা জুবায়ের",
  "মুহাম্মদ হুজাইফা",
  "সালমান ফারসি",
  "মোঃ আনাস বিন মালিক",
  "মুহাম্মদ হামজা",
  "মুয়াজ বিন জাবাল",
  "মোঃ রিফাত হোসাইন",
  "নাজমুল হুদা",
  "মুহাম্মদ শাহরিয়ার কবির",
  "মোঃ ফাহিম মুনতাসির",
  "জুবায়ের আল মাহমুদ",
  "মুহাম্মদ সাদমান সাদিক",
  "মোঃ মিনহাজুল আবেদীন",
  "রাফিউজ্জামান রাহাত",
  "মুহাম্মদ ইব্রাহিম খলিল",
  "মোঃ ইসমাইল হোসাইন",
  "তারেক মনোয়ার",
  "মুহাম্মদ শোয়াইব",
  "মোঃ আরিফুল ইসলাম",
  "সিফাতুল্লাহ মারুফ",
  "মুহাম্মদ মাহির তাজওয়ার",
  "মোঃ নাইমুর রহমান",
  "আহনাফ আবিদ",
  "মুহাম্মদ আদনান সামি",
  "মোঃ আসাদুজ্জামান",
];

const FEMALE_STUDENT_NAMES = [
  "ফাতিমা তুজ জোহরা",
  "আয়েশা সিদ্দিকা",
  "খাদিজা তুল কুবরা",
  "মারিয়াম বিনতে হাসান",
  "হাফসা আক্তার",
  "জয়নব খাতুন",
  "সুমাইয়া ইসলাম",
  "নুসরাত জাহান মিম",
  "তাসনিম তাবাসসুম",
  "সাফিয়া সুলতানা",
  "রুমানা আক্তার",
  "মিম্মাতুল জান্নাত",
  "লামিয়া রহমান",
  "উম্মে হাবিবা",
  "তায়্যিবা তাসনিম",
];

const FATHER_NAMES = [
  "মাওলানা রফিকুল ইসলাম", "আলহাজ্ব মোঃ শফিকুর রহমান", "মোঃ মিজানুর রহমান", "হাফেজ মোঃ নূরুল ইসলাম",
  "মোঃ কামাল উদ্দিন", "মোঃ সাইফুল্লাহ খান", "মোঃ আবুল কালাম আজাদ", "মোঃ জহিরুল ইসলাম",
  "মোঃ মোস্তাফিজুর রহমান", "মোঃ ফজলুল হক", "মোঃ দেলোয়ার হোসাইন", "মোঃ নজরুল ইসলাম",
  "মোঃ মাহবুবুর রহমান", "মোঃ সিরাজুল ইসলাম", "মোঃ হাবিবুর রহমান", "মোঃ মনিরুজ্জামান",
  "মোঃ শামসুল আলম", "মোঃ আমিনুল ইসলাম", "মোঃ তোফাজ্জল হোসাইন", "মোঃ বেলায়েত হোসাইন",
  "মোঃ শহীদুল ইসলাম", "মোঃ শাহ আলম", "মোঃ খলিলুর রহমান", "মোঃ আব্দুস সালাম",
  "মোঃ ইকবাল হোসাইন", "মোঃ জাহাঙ্গীর আলম", "মোঃ লিয়াকত আলী", "মোঃ আজিজুল হক",
  "মোঃ মোশাররফ হোসাইন", "মোঃ আনোয়ার হোসাইন", "মোঃ ইউসুফ আলী", "মোঃ লুৎফর রহমান",
  "মোঃ ফারুক আহমেদ", "মোঃ সোহরাব হোসাইন", "মোঃ গিয়াস উদ্দিন", "মোঃ সুলতান মাহমুদ",
  "মোঃ বাবুল মিয়া", "মোঃ জাফর ইকবাল",
];

const MOTHER_NAMES = [
  "মোসাঃ রহিমা বেগম", "মোসাঃ ফাতেমা খাতুন", "মোসাঃ আমেনা বেগম", "মোসাঃ সালেহা খাতুন",
  "মোসাঃ জেসমিন আক্তার", "মোসাঃ হালিমা বেগম", "মোসাঃ রোকেয়া বেগম", "মোসাঃ শামসুন নাহার",
  "মোসাঃ মারুফা বেগম", "মোসাঃ নাসরিন সুলতানা", "মোসাঃ মনোয়ারা বেগম", "মোসাঃ শাহিদা খাতুন",
  "মোসাঃ খাদিজা বেগম", "মোসাঃ তাহমিনা আক্তার", "মোসাঃ রেহানা পারভীন", "মোসাঃ হাসিনা আক্তার",
  "মোসাঃ সুফিয়া খাতুন", "মোসাঃ রাবেয়া বসরী", "মোসাঃ নূরজাহান বেগম", "মোসাঃ আনোয়ারা বেগম",
  "মোসাঃ বিলকিস আক্তার", "মোসাঃ সাবিনা ইয়াসমিন", "মোসাঃ পারভীন আক্তার", "মোসাঃ মরিয়ম বেগম",
  "মোসাঃ কুলসুম বেগম", "মোসাঃ জরিনা খাতুন", "মোসাঃ আছিয়া বেগম", "মোসাঃ শরীফা খাতুন",
  "মোসাঃ রোকসানা বেগম", "মোসাঃ নাজমা আক্তার", "মোসাঃ সাজেদা খাতুন", "মোসাঃ ফিরোজা বেগম",
  "মোসাঃ আয়েশা খাতুন", "মোসাঃ মহসিনা বেগম", "মোসাঃ জাকিয়া সুলতানা", "মোসাঃ তানিয়া আক্তার",
  "মোসাঃ সুরাইয়া বেগম", "মোসাঃ মাহমুদা খাতুন",
];

const OCCUPATIONS = [
  "ব্যবসা", "চাকরিজীবী", "ইমাম ও খতিব", "শিক্ষক", "কৃষি", "প্রবাসী", "দোকানদার", "সরকারি চাকরিজীবী",
];

const DHAKA_ADDRESSES = [
  "বাসা-১২, রোড-৪, মোহাম্মদপুর, ঢাকা-১২০৭",
  "হোল্ডিং-৪৫, বসিলা রোড, মোহাম্মদপুর, ঢাকা",
  "সেক্টর-৩, ব্লক-বি, আদাবর, ঢাকা",
  "মিরপুর-১১, পল্লবী, ঢাকা-১২১৬",
  "শ্যামলী রিং রোড, ঢাকা-১২০৭",
  "ধানমন্ডি-১৫, জিগাতলা, ঢাকা-১২০৯",
  "লালমাটিয়া ব্লক-সি, ঢাকা-১২০৭",
  "কল্যাণপুর মেইন রোড, ঢাকা-১২১৬",
  "কামরাঙ্গীরচর, পূর্ব রসুলপুর, ঢাকা",
  "যাত্রাবাড়ী, কাজলাপাড়া, ঢাকা-১২০৪",
];

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];

/* ============================================================================
   HELPER: Date formatting in Bangladesh Time (+06:00)
   ============================================================================ */
function getBDDateStr(offsetDays = 0) {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const bd = new Date(utc + 6 * 3600000 + offsetDays * 86400000);
  return bd.toISOString().slice(0, 10);
}

function getBDMonthName(monthIndex0) {
  const names = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  return names[(monthIndex0 + 12) % 12];
}

/* ============================================================================
   CLEANUP FOR IDEMPOTENCY (ONLY TARGETS DEMO SLUG)
   ============================================================================ */
async function cleanupExistingDemo(db) {
  const existing = await db.collection("madrasas").findOne({ slug: DEMO_SLUG });
  if (!existing) return;

  const mid = existing._id;
  const filter = { $in: [mid, mid.toString()] };

  const collections = [
    "users", "designations", "staff", "parents", "students",
    "classes", "sections", "subjectTypes", "subjects", "syllabuses",
    "class_routines", "exam_names", "exams", "exam_schedules", "grades", "results",
    "attendance", "homework", "homework_submissions",
    "accounts", "transactions", "donations",
    "fee_types", "fee_heads", "fee_setups", "student_fees",
    "salary_setups", "salary_payments",
    "boarding_students", "meal_schedules", "daily_meal_logs", "boarding_bazar", "boarding_bills", "boarding_inventory", "boarding_guest_meals",
    "transport_vehicles", "transport_routes", "transport_students", "transport_daily_logs", "transport_expenses", "transport_bills",
    "hifz_settings", "hifz_daily_entries", "hifz_weekly_reviews",
    "books", "book_issues",
    "portal_settings", "print_templates", "certificates", "sms_logs", "leave_applications",
  ];

  console.log(`Cleaning up existing demo madrasa (${existing.madrasa_code} / ${mid})...`);
  for (const col of collections) {
    await db.collection(col).deleteMany({ madrasa_id: filter });
  }
  await db.collection("madrasas").deleteOne({ _id: mid });
}

/* ============================================================================
   MAIN SEED FUNCTION
   ============================================================================ */
async function seed() {
  const { db, client } = await mongoConnect();
  const now = Date.now();
  const todayStr = getBDDateStr(0);
  const currentYear = parseInt(todayStr.slice(0, 4), 10);
  const currentMonthIdx = parseInt(todayStr.slice(5, 7), 10) - 1;
  const currentMonthStr = todayStr.slice(0, 7);

  try {
    await cleanupExistingDemo(db);
    await ensureAllMadrasaCodes(db);
    const madrasaCode = await getNextMadrasaCode(db);
    const madrasaLogo = generateMadrasaLogoSvg();

    // ------------------------------------------------------------------------
    // 1. MADRASA TENANT & ADMIN USER
    // ------------------------------------------------------------------------
    const madrasaDoc = {
      madrasa_code: madrasaCode,
      name: "জামিয়া ইসলামিয়া দারুল উলুম (ডেমো)",
      englishName: "Jamia Islamia Darul Uloom (Demo)",
      arabicName: "الجامعة الإسلامية دار العلوم",
      slug: DEMO_SLUG,
      address: "৪২/বি মসজিদ রোড, মোহাম্মদপুর, ঢাকা-১২০৭",
      phone: "01711000000",
      contact_email: DEMO_ADMIN_EMAIL,
      logo: madrasaLogo,
      status: "Active",
      statusMessage: "",
      plan: "Premium",
      subscription: {
        plan: "premium",
        billingCycle: "yearly",
        price: 19990,
        studentLimit: 500,
        status: "active",
        startDate: new Date(`${currentYear}-01-01T00:00:00Z`),
        nextBillingDate: new Date(`${currentYear + 1}-01-01T00:00:00Z`),
      },
      created_at: new Date(),
      updated_at: new Date(),
    };
    const madrasaRes = await db.collection("madrasas").insertOne(madrasaDoc);
    const madrasaOid = madrasaRes.insertedId;
    const madrasaStr = madrasaOid.toString();

    const adminPhoto = generatePortraitSvg({ seed: 101, category: "teacher_male", labelInitials: "MK" });
    const adminPassHash = await authService.hashPassword("Demo@123");
    const staffDefaultPassHash = await authService.hashPassword("123456");

    const adminUserRes = await db.collection("users").insertOne({
      username: DEMO_ADMIN_USERNAME,
      name: "মাওলানা মুফতি আব্দুল করিম",
      email: DEMO_ADMIN_EMAIL,
      phone: "01711000000",
      password: adminPassHash,
      role: "admin",
      avatar: adminPhoto,
      photo: adminPhoto,
      madrasa_id: madrasaOid,
      created_at: now,
      updated_at: now,
    });
    console.log(`Created Madrasa: ${madrasaDoc.name} (${madrasaCode}, id=${madrasaStr})`);

    // ------------------------------------------------------------------------
    // 2. DESIGNATIONS
    // ------------------------------------------------------------------------
    const designationDefs = [
      { title: "মুহতামিম (অধ্যক্ষ)", department: "Administration", description: "প্রতিষ্ঠান প্রধান" },
      { title: "নাযিমে তালিমাত", department: "Academic", description: "শিক্ষা সচিব ও পরীক্ষা নিয়ন্ত্রক" },
      { title: "মুহাদ্দিস", department: "Academic", description: "উচ্চতর হাদীস ও তাফসীর বিভাগ" },
      { title: "সিনিয়র শিক্ষক (কিতাব)", department: "Academic", description: "কিতাব বিভাগ পাঠদান" },
      { title: "হাফেজ ও ক্বারী (হিফজ)", department: "Hifz", description: "হিফজুল কুরআন ও তাজবীদ" },
      { title: "সহকারী শিক্ষক (নাজেরা ও নূরানী)", department: "Academic", description: "প্রাথমিক নূরানী ও নাজেরা" },
      { title: "বাংলা ও ইংরেজি শিক্ষক", department: "Academic", description: "সাধারণ শিক্ষা বিভাগ" },
      { title: "হিসাবরক্ষক", department: "Accounts", description: "অর্থ ও ফি ব্যবস্থাপনা" },
    ];
    await db.collection("designations").insertMany(
      designationDefs.map((d) => ({ ...d, madrasa_id: madrasaOid, created_at: now, updated_at: now }))
    );

    // ------------------------------------------------------------------------
    // 3. STAFF & TEACHERS (12 TOTAL - ALL WITH PORTRAIT PHOTOS & USERS)
    // ------------------------------------------------------------------------
    const staffDefs = [
      {
        employeeID: "EMP-101",
        name: "মাওলানা মুফতি আব্দুল করিম",
        role: "teacher",
        designation: "মুহতামিম (অধ্যক্ষ)",
        department: "Administration",
        qualification: "দাওরায়ে হাদীস ও ইফতা (জামিয়া রাহমানিয়া)",
        totalExperience: "১৮ বছর",
        gender: "Male",
        bloodGroup: "O+",
        dob: "1976-04-12",
        phone: "01711000001",
        email: "teacher1.demo@madrasasheba.com",
        joinDate: "2015-01-10",
        basic_salary: 28000,
        house_rent: 5000,
        medical_allowance: 2000,
        transport_allowance: 1500,
        other_allowance: 1500,
      },
      {
        employeeID: "EMP-102",
        name: "মাওলানা মাহমুদুল হাসান",
        role: "talimat",
        designation: "নাযিমে তালিমাত",
        department: "Academic",
        qualification: "দাওরায়ে হাদীস (বেফাকুল মাদারিস)",
        totalExperience: "১৪ বছর",
        gender: "Male",
        bloodGroup: "A+",
        dob: "1980-08-22",
        phone: "01711000002",
        email: "talimat.demo@madrasasheba.com",
        joinDate: "2017-02-01",
        basic_salary: 24000,
        house_rent: 4000,
        medical_allowance: 1500,
        transport_allowance: 1000,
        other_allowance: 1000,
      },
      {
        employeeID: "EMP-103",
        name: "মাওলানা মুফতি জাকারিয়া",
        role: "teacher",
        designation: "মুহাদ্দিস",
        department: "Academic",
        qualification: "তাকমীল ফিল হাদীস ও তাখাসসুস ফিল ফিকহ",
        totalExperience: "১২ বছর",
        gender: "Male",
        bloodGroup: "B+",
        dob: "1983-11-05",
        phone: "01711000003",
        email: "teacher3.demo@madrasasheba.com",
        joinDate: "2018-01-15",
        basic_salary: 22000,
        house_rent: 3500,
        medical_allowance: 1500,
        transport_allowance: 1000,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-104",
        name: "মাওলানা সাইফুল ইসলাম",
        role: "teacher",
        designation: "সিনিয়র শিক্ষক (কিতাব)",
        department: "Academic",
        qualification: "দাওরায়ে হাদীস, এম.এ (ইসলামিক স্টাডিজ)",
        totalExperience: "১০ বছর",
        gender: "Male",
        bloodGroup: "AB+",
        dob: "1986-03-18",
        phone: "01711000004",
        email: "teacher4.demo@madrasasheba.com",
        joinDate: "2019-01-05",
        basic_salary: 19000,
        house_rent: 3000,
        medical_allowance: 1200,
        transport_allowance: 800,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-105",
        name: "হাফেজ ক্বারী আব্দুর রহমান",
        role: "teacher",
        designation: "হাফেজ ও ক্বারী (হিফজ)",
        department: "Hifz",
        qualification: "হিফজুল কুরআন ও ইলমুল কিরাআত (হুফফাজুল কুরআন)",
        totalExperience: "১১ বছর",
        gender: "Male",
        bloodGroup: "O+",
        dob: "1985-07-09",
        phone: "01711000005",
        email: "teacher5.demo@madrasasheba.com",
        joinDate: "2018-06-10",
        basic_salary: 18500,
        house_rent: 3000,
        medical_allowance: 1200,
        transport_allowance: 800,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-106",
        name: "হাফেজ বেলাল হোসাইন",
        role: "teacher",
        designation: "হাফেজ ও ক্বারী (হিফজ)",
        department: "Hifz",
        qualification: "হাফেজে কুরআন ও মেশকাত শরীফ",
        totalExperience: "৭ বছর",
        gender: "Male",
        bloodGroup: "A-",
        dob: "1991-02-14",
        phone: "01711000006",
        email: "teacher6.demo@madrasasheba.com",
        joinDate: "2020-03-01",
        basic_salary: 16000,
        house_rent: 2500,
        medical_allowance: 1000,
        transport_allowance: 500,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-107",
        name: "মাওলানা তানভীর আহমেদ",
        role: "teacher",
        designation: "সহকারী শিক্ষক (নাজেরা ও নূরানী)",
        department: "Academic",
        qualification: "নূরানী মুয়াল্লিম প্রশিক্ষণ ও ফাযিল",
        totalExperience: "৬ বছর",
        gender: "Male",
        bloodGroup: "B+",
        dob: "1993-09-25",
        phone: "01711000007",
        email: "teacher7.demo@madrasasheba.com",
        joinDate: "2021-01-12",
        basic_salary: 15000,
        house_rent: 2500,
        medical_allowance: 1000,
        transport_allowance: 500,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-108",
        name: "মাওলানা রাশেদুল ইসলাম",
        role: "teacher",
        designation: "সহকারী শিক্ষক (নাজেরা ও নূরানী)",
        department: "Academic",
        qualification: "নূরানী মুয়াল্লিম ও কামিল (হাদীস)",
        totalExperience: "৮ বছর",
        gender: "Male",
        bloodGroup: "O-",
        dob: "1990-12-03",
        phone: "01711000008",
        email: "teacher8.demo@madrasasheba.com",
        joinDate: "2020-01-08",
        basic_salary: 15500,
        house_rent: 2500,
        medical_allowance: 1000,
        transport_allowance: 500,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-109",
        name: "মোঃ কামরুল হাসান",
        role: "teacher",
        designation: "বাংলা ও ইংরেজি শিক্ষক",
        department: "Academic",
        qualification: "বি.এ (অনার্স), এম.এ (ইংরেজি)",
        totalExperience: "৬ বছর",
        gender: "Male",
        bloodGroup: "A+",
        dob: "1992-05-19",
        phone: "01711000009",
        email: "teacher9.demo@madrasasheba.com",
        joinDate: "2022-01-10",
        basic_salary: 16500,
        house_rent: 2500,
        medical_allowance: 1000,
        transport_allowance: 500,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-110",
        name: "উস্তাজা ফাতেমা খাতুন",
        role: "teacher",
        designation: "সহকারী শিক্ষক (নাজেরা ও নূরানী)",
        department: "Academic",
        qualification: "আলিমা ও নূরানী প্রশিক্ষণপ্রাপ্ত",
        totalExperience: "৫ বছর",
        gender: "Female",
        bloodGroup: "B+",
        dob: "1995-06-11",
        phone: "01711000010",
        email: "teacher10.demo@madrasasheba.com",
        joinDate: "2022-05-01",
        basic_salary: 14500,
        house_rent: 2500,
        medical_allowance: 1000,
        transport_allowance: 500,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-111",
        name: "উস্তাজা আয়েশা সিদ্দিকা",
        role: "teacher",
        designation: "বাংলা ও ইংরেজি শিক্ষক",
        department: "Academic",
        qualification: "ফাযিল ও বি.এড",
        totalExperience: "৪ বছর",
        gender: "Female",
        bloodGroup: "O+",
        dob: "1996-10-28",
        phone: "01711000011",
        email: "teacher11.demo@madrasasheba.com",
        joinDate: "2023-01-15",
        basic_salary: 14000,
        house_rent: 2000,
        medical_allowance: 1000,
        transport_allowance: 500,
        other_allowance: 500,
      },
      {
        employeeID: "EMP-112",
        name: "মোঃ তারেক আজিজ",
        role: "accountant",
        designation: "হিসাবরক্ষক",
        department: "Accounts",
        qualification: "এম.বি.এ (হিসাববিজ্ঞান)",
        totalExperience: "৭ বছর",
        gender: "Male",
        bloodGroup: "AB-",
        dob: "1991-01-30",
        phone: "01711000012",
        email: "accountant.demo@madrasasheba.com",
        joinDate: "2021-07-01",
        basic_salary: 18000,
        house_rent: 3000,
        medical_allowance: 1200,
        transport_allowance: 800,
        other_allowance: 500,
      },
    ];

    const staffDocs = [];
    for (let i = 0; i < staffDefs.length; i++) {
      const def = staffDefs[i];
      const photo =
        i === 0
          ? adminPhoto
          : generatePortraitSvg({
              seed: 101 + i,
              category: def.gender === "Female" ? "teacher_female" : "teacher_male",
              labelInitials: def.employeeID,
            });

      const userInsert = await db.collection("users").insertOne({
        username: def.phone,
        name: def.name,
        email: def.email,
        phone: def.phone,
        password: staffDefaultPassHash,
        role: def.role,
        avatar: photo,
        photo: photo,
        madrasa_id: madrasaOid,
        created_at: now,
        updated_at: now,
      });

      const staffPayload = {
        employeeID: def.employeeID,
        userId: userInsert.insertedId,
        madrasa_id: madrasaOid,
        name: def.name,
        role: def.role,
        designation: def.designation,
        department: def.department,
        joinDate: def.joinDate,
        qualification: def.qualification,
        totalExperience: def.totalExperience,
        gender: def.gender,
        bloodGroup: def.bloodGroup,
        dob: def.dob,
        phone: def.phone,
        email: def.email,
        address: DHAKA_ADDRESSES[i % DHAKA_ADDRESSES.length],
        photo: photo,
        socialLinks: { facebook: "", twitter: "", linkedin: "" },
        paymentDetails: {
          method: i % 2 === 0 ? "Bank" : "Mobile Banking",
          bankName: i % 2 === 0 ? "Islami Bank Bangladesh PLC" : "",
          holderName: i % 2 === 0 ? def.name : "",
          branch: i % 2 === 0 ? "Mohammadpur Branch" : "",
          address: "Dhaka",
          ifsc: "",
          accountNo: i % 2 === 0 ? `20501122000${10 + i}` : "",
          mobileMethods: i % 2 === 1 ? ["Bkash"] : [],
          mobileNumber: i % 2 === 1 ? def.phone : "",
        },
        status: "Active",
        created_at: now + i,
        updated_at: now + i,
      };
      const staffInsert = await db.collection("staff").insertOne(staffPayload);
      await db.collection("users").updateOne(
        { _id: userInsert.insertedId },
        { $set: { reference_id: staffInsert.insertedId } }
      );

      staffDocs.push({ _id: staffInsert.insertedId, ...staffPayload, salaryDef: def });
    }
    console.log(`Created ${staffDocs.length} Staff / Teachers (100% with photos & logins)`);

    // ------------------------------------------------------------------------
    // 4. CLASSES, SECTIONS, SUBJECT TYPES, SUBJECTS, SYLLABUSES
    // ------------------------------------------------------------------------
    const classDefs = [
      { name: "নূরানী (প্রথম শ্রেণি)", level: "Primary", tuitionFee: 800, teacherIdx: 6, description: "প্রাথমিক নূরানী কায়দা, দোয়া ও সাধারণ শিক্ষা" },
      { name: "নাজেরা (দ্বিতীয় শ্রেণি)", level: "Primary", tuitionFee: 900, teacherIdx: 7, description: "শুদ্ধ তাজবীদসহ সম্পূর্ণ কুরআন শরীফ নাজেরা" },
      { name: "হিফজুল কুরআন বিভাগ", level: "Primary", tuitionFee: 1200, teacherIdx: 4, description: "তিন বছরে পূর্ণ ৩০ পারা কুরআন মুখস্থ বিভাগ" },
      { name: "তাইসীর ও মীযান (কিতাব)", level: "Secondary", tuitionFee: 1000, teacherIdx: 3, description: "আরবি ব্যাকরণ (সরফ-নাহু) ও প্রাথমিক ফিকহ" },
      { name: "হেদায়াতুন্নাহু ও কাফিয়া", level: "Secondary", tuitionFee: 1100, teacherIdx: 2, description: "উচ্চতর আরবি সাহিত্য, ফিকহ ও উসূল" },
    ];

    const classDocs = [];
    const sectionDocs = [];
    for (let i = 0; i < classDefs.length; i++) {
      const cDef = classDefs[i];
      const classTeacher = staffDocs[cDef.teacherIdx];
      const clsRes = await db.collection("classes").insertOne({
        name: cDef.name,
        level: cDef.level,
        section_id: "",
        students: 10,
        subjects: 5,
        tuitionFee: cDef.tuitionFee,
        classTeacher_id: classTeacher._id.toString(),
        status: "active",
        description: cDef.description,
        madrasa_id: madrasaStr,
        created_at: now + i,
        updated_at: now + i,
      });
      const classIdStr = clsRes.insertedId.toString();

      // Create sections (class 3 "তাইসীর ও মীযান" gets 2 sections: বালক শাখা & বালিকা শাখা)
      const secNames = i === 3 ? ["বালক শাখা", "বালিকা শাখা"] : [i === 2 ? "হাফেজিয়া" : "ক শাখা"];
      const clsSections = [];
      for (let sIdx = 0; sIdx < secNames.length; sIdx++) {
        const secTeacher = i === 3 && sIdx === 1 ? staffDocs[9] : classTeacher;
        const secRes = await db.collection("sections").insertOne({
          name: secNames[sIdx],
          status: "active",
          class_id: classIdStr,
          capacity: 30,
          roomNumber: `${101 + i * 10 + sIdx}`,
          teacher_id: secTeacher._id.toString(),
          madrasa_id: madrasaStr,
          created_at: now + i,
          updated_at: now + i,
        });
        clsSections.push({ _id: secRes.insertedId, name: secNames[sIdx], class_id: classIdStr });
        sectionDocs.push({ _id: secRes.insertedId, name: secNames[sIdx], class_id: classIdStr });
      }
      await db.collection("classes").updateOne(
        { _id: clsRes.insertedId },
        { $set: { section_id: clsSections[0]._id.toString() } }
      );
      classDocs.push({ _id: clsRes.insertedId, ...cDef, sections: clsSections });
    }

    // Subject Types
    await db.collection("subjectTypes").insertMany([
      { name: "কুরআন ও তাজবীদ", code: "QRN", status: "active", madrasa_id: madrasaStr, created_at: now, updated_at: now },
      { name: "আরবি ও ফিকহ", code: "ARB", status: "active", madrasa_id: madrasaStr, created_at: now, updated_at: now },
      { name: "সাধারণ বিষয়", code: "GEN", status: "active", madrasa_id: madrasaStr, created_at: now, updated_at: now },
    ]);

    // Subjects (5 per class = 25)
    const subjectTemplates = [
      [
        { name: "নূরানী কায়দা ও কুরআন", code: "NR-101", teacherIdx: 6 },
        { name: "ইসলামিয়াত ও মাসনূন দোয়া", code: "NR-102", teacherIdx: 7 },
        { name: "বাংলা শিক্ষা", code: "NR-103", teacherIdx: 10 },
        { name: "প্রাথমিক গণিত", code: "NR-104", teacherIdx: 8 },
        { name: "ইংরেজি শিক্ষা", code: "NR-105", teacherIdx: 8 },
      ],
      [
        { name: "নাজেরা কুরআন ও তাজবীদ", code: "NZ-201", teacherIdx: 7 },
        { name: "মাসআলা-মাসায়েল ও আদব", code: "NZ-202", teacherIdx: 6 },
        { name: "বাংলা সাহিত্য", code: "NZ-203", teacherIdx: 10 },
        { name: "পাটিগণিত", code: "NZ-204", teacherIdx: 8 },
        { name: "ইংরেজি গ্রামার", code: "NZ-205", teacherIdx: 8 },
      ],
      [
        { name: "হিফজুল কুরআন (সবক ও আমুখতা)", code: "HF-301", teacherIdx: 4 },
        { name: "তাজবীদ ও মাখরাজ", code: "HF-302", teacherIdx: 5 },
        { name: "মাসনূন দোয়া ও হাদীস", code: "HF-303", teacherIdx: 4 },
        { name: "বাংলা ও সমাজ", code: "HF-304", teacherIdx: 10 },
        { name: "ব্যবহারিক গণিত", code: "HF-305", teacherIdx: 8 },
      ],
      [
        { name: "মীযানুস সরফ", code: "MZ-401", teacherIdx: 3 },
        { name: "নাহবেমীর", code: "MZ-402", teacherIdx: 1 },
        { name: "মুখতাসারুল কুদূরী (ফিকহ)", code: "MZ-403", teacherIdx: 2 },
        { name: "বাংলা ও ইতিহাস", code: "MZ-404", teacherIdx: 10 },
        { name: "ইংরেজি ও গণিত", code: "MZ-405", teacherIdx: 8 },
      ],
      [
        { name: "হেদায়াতুন্নাহু", code: "HD-501", teacherIdx: 2 },
        { name: "শরহে মিআতে আমেল", code: "HD-502", teacherIdx: 3 },
        { name: "নূরুল আনওয়ার ও উসূলে ফিকহ", code: "HD-503", teacherIdx: 0 },
        { name: "মিশকাতুল মাসাবীহ (হাদীস)", code: "HD-504", teacherIdx: 2 },
        { name: "ইংরেজি ও সাধারণ বিজ্ঞান", code: "HD-505", teacherIdx: 8 },
      ],
    ];

    const subjectsByClass = {};
    const allSubjects = [];
    for (let cIdx = 0; cIdx < classDocs.length; cIdx++) {
      const cls = classDocs[cIdx];
      const classIdStr = cls._id.toString();
      subjectsByClass[classIdStr] = [];
      for (const sub of subjectTemplates[cIdx]) {
        const subRes = await db.collection("subjects").insertOne({
          name: sub.name,
          code: sub.code,
          class_id: classIdStr,
          section_id: cls.sections[0]._id.toString(),
          status: "active",
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        });
        const subDoc = { _id: subRes.insertedId, ...sub, class_id: classIdStr };
        subjectsByClass[classIdStr].push(subDoc);
        allSubjects.push(subDoc);
      }
    }

    // Syllabuses (First 2 subjects of each class)
    const syllabusDocs = [];
    for (let cIdx = 0; cIdx < classDocs.length; cIdx++) {
      const cls = classDocs[cIdx];
      const subs = subjectsByClass[cls._id.toString()];
      for (let s = 0; s < 2; s++) {
        syllabusDocs.push({
          class_id: cls._id.toString(),
          subject_id: subs[s]._id.toString(),
          description: `${cls.name} — ${subs[s].name} এর বার্ষিক সিলেবাস: ১ম সাময়িকে প্রথম ৪০%, অর্ধবার্ষিকে পরবর্তী ৩০% এবং বার্ষিক পরীক্ষায় সম্পূর্ণ পাঠ্যবই মূল্যায়িত হবে।`,
          status: "active",
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        });
      }
    }
    await db.collection("syllabuses").insertMany(syllabusDocs);

    // ------------------------------------------------------------------------
    // 5. CLASS ROUTINES (Saturday - Thursday for all 5 classes)
    // ------------------------------------------------------------------------
    const routineDays = ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"];
    const timeSlots = [
      ["08:30", "09:15"],
      ["09:15", "10:00"],
      ["10:15", "11:00"],
      ["11:00", "11:45"],
      ["12:00", "12:45"],
    ];
    const routineDocs = [];
    for (let cIdx = 0; cIdx < classDocs.length; cIdx++) {
      const cls = classDocs[cIdx];
      const classIdStr = cls._id.toString();
      const subs = subjectsByClass[classIdStr];
      for (const sec of cls.sections) {
        for (let dIdx = 0; dIdx < routineDays.length; dIdx++) {
          const periods = subs.map((sub, pIdx) => {
            const rotatedSub = subs[(pIdx + dIdx) % subs.length];
            const teacher = staffDocs[rotatedSub.teacherIdx];
            return {
              startTime: timeSlots[pIdx][0],
              endTime: timeSlots[pIdx][1],
              subject_id: rotatedSub._id.toString(),
              teacher_id: teacher._id.toString(),
              roomNumber: `রুম-${101 + cIdx}`,
            };
          });
          routineDocs.push({
            class_id: classIdStr,
            section_id: sec._id.toString(),
            day: routineDays[dIdx],
            periods,
            madrasa_id: madrasaStr,
            created_at: now,
            updated_at: now,
          });
        }
      }
    }
    await db.collection("class_routines").insertMany(routineDocs);
    console.log(`Created ${classDocs.length} Classes, ${sectionDocs.length} Sections, ${allSubjects.length} Subjects, ${routineDocs.length} Class Routines`);

    // ------------------------------------------------------------------------
    // 6. TRANSPORT VEHICLES & ROUTES
    // ------------------------------------------------------------------------
    const vehicle1 = await db.collection("transport_vehicles").insertOne({
      madrasa_id: madrasaOid,
      vehicle_no: "ঢাকা মেট্রো-চ-৫১-২২৪৮",
      vehicle_name: "দারুল উলুম মাইক্রোবাস-০১",
      vehicle_type: "Microbus",
      seat_capacity: 14,
      driver_name: "মোঃ জাকির হোসাইন",
      driver_phone: "01715000101",
      helper_name: "মোঃ সুমন মিয়া",
      helper_phone: "01715000102",
      status: "Active",
      created_at: now,
      updated_at: now,
    });
    const vehicle2 = await db.collection("transport_vehicles").insertOne({
      madrasa_id: madrasaOid,
      vehicle_no: "ঢাকা মেট্রো-গ-৩২-৮৮৯১",
      vehicle_name: "দারুল উলুম স্কুল ভ্যান-০২",
      vehicle_type: "Van",
      seat_capacity: 12,
      driver_name: "মোঃ ফারুক মিয়া",
      driver_phone: "01715000103",
      helper_name: "মোঃ রাসেল",
      helper_phone: "01715000104",
      status: "Active",
      created_at: now,
      updated_at: now,
    });

    const route1 = await db.collection("transport_routes").insertOne({
      madrasa_id: madrasaOid,
      route_name: "মোহাম্মদপুর - ধানমন্ডি রুট",
      route_code: "RT-01",
      vehicle_id: vehicle1.insertedId.toString(),
      vehicle_no: "ঢাকা মেট্রো-চ-৫১-২২৪৮",
      start_point: "জিগাতলা বাস স্ট্যান্ড",
      end_point: "মাদ্রাসা ক্যাম্পাস",
      morning_start_time: "07:30",
      afternoon_return_time: "14:00",
      default_fee: 1200,
      stops: [
        { stop_name: "জিগাতলা", pickup_time: "07:30", drop_time: "14:30", monthly_fee: 1200 },
        { stop_name: "শংকর বাস স্ট্যান্ড", pickup_time: "07:45", drop_time: "14:20", monthly_fee: 1000 },
        { stop_name: "মোহাম্মদপুর টাউন হল", pickup_time: "08:00", drop_time: "14:10", monthly_fee: 800 },
      ],
      status: "Active",
      created_at: now,
      updated_at: now,
    });

    const route2 = await db.collection("transport_routes").insertOne({
      madrasa_id: madrasaOid,
      route_name: "মিরপুর - শ্যামলী রুট",
      route_code: "RT-02",
      vehicle_id: vehicle2.insertedId.toString(),
      vehicle_no: "ঢাকা মেট্রো-গ-৩২-৮৮৯১",
      start_point: "মিরপুর-১০ গোলচত্বর",
      end_point: "মাদ্রাসা ক্যাম্পাস",
      morning_start_time: "07:20",
      afternoon_return_time: "14:00",
      default_fee: 1400,
      stops: [
        { stop_name: "মিরপুর-১০", pickup_time: "07:20", drop_time: "14:40", monthly_fee: 1400 },
        { stop_name: "কল্যাণপুর", pickup_time: "07:40", drop_time: "14:25", monthly_fee: 1100 },
        { stop_name: "শ্যামলী স্কয়ার", pickup_time: "07:55", drop_time: "14:15", monthly_fee: 900 },
      ],
      status: "Active",
      created_at: now,
      updated_at: now,
    });
    const routesList = [
      { _id: route1.insertedId, route_name: "মোহাম্মদপুর - ধানমন্ডি রুট", stops: ["জিগাতলা", "শংকর বাস স্ট্যান্ড", "মোহাম্মদপুর টাউন হল"], fees: [1200, 1000, 800] },
      { _id: route2.insertedId, route_name: "মিরপুর - শ্যামলী রুট", stops: ["মিরপুর-১০", "কল্যাণপুর", "শ্যামলী স্কয়ার"], fees: [1400, 1100, 900] },
    ];

    // ------------------------------------------------------------------------
    // 7. PARENTS (38 FAMILIES - ALL WITH FATHER & MOTHER PHOTOS + LOGIN)
    // ------------------------------------------------------------------------
    const parentDocs = [];
    for (let i = 0; i < 38; i++) {
      const contact = `01811000${String(i + 1).padStart(3, "0")}`;
      const motherContact = `01911000${String(i + 1).padStart(3, "0")}`;
      const fatherPhoto = generatePortraitSvg({ seed: 200 + i, category: "father" });
      const motherPhoto = generatePortraitSvg({ seed: 300 + i, category: "mother" });

      const userInsert = await db.collection("users").insertOne({
        username: contact,
        name: FATHER_NAMES[i],
        email: `guardian${i + 1}.demo@madrasasheba.com`,
        phone: contact,
        password: staffDefaultPassHash,
        role: "guardian",
        avatar: fatherPhoto,
        photo: fatherPhoto,
        madrasa_id: madrasaOid,
        created_at: now,
        updated_at: now,
      });

      const parentPayload = {
        fatherName: FATHER_NAMES[i],
        motherName: MOTHER_NAMES[i],
        fatherOccupation: OCCUPATIONS[i % OCCUPATIONS.length],
        motherOccupation: i % 5 === 0 ? "শিক্ষিকা" : "গৃহিণী",
        contact,
        motherContact,
        email: `guardian${i + 1}.demo@madrasasheba.com`,
        address: DHAKA_ADDRESSES[i % DHAKA_ADDRESSES.length],
        fatherPhoto,
        motherPhoto,
        guardianNID: `198${(i % 9) + 1}4712000${100 + i}`,
        userId: userInsert.insertedId,
        madrasa_id: madrasaOid,
        created_at: now + i,
        updated_at: now + i,
      };
      const pInsert = await db.collection("parents").insertOne(parentPayload);
      await db.collection("users").updateOne(
        { _id: userInsert.insertedId },
        { $set: { reference_id: pInsert.insertedId } }
      );
      parentDocs.push({ _id: pInsert.insertedId, ...parentPayload });
    }
    console.log(`Created ${parentDocs.length} Parents (100% with Father & Mother photos)`);

    // ------------------------------------------------------------------------
    // 8. 50 STUDENTS (10 PER CLASS - ALL WITH PORTRAIT PHOTOS & USERS)
    // ------------------------------------------------------------------------
    // Gender distribution per class (Total = 35 Male, 15 Female):
    // Class 0 (নূরানী): 6 Male, 4 Female
    // Class 1 (নাজেরা): 6 Male, 4 Female
    // Class 2 (হিফজ): 10 Male, 0 Female
    // Class 3 (তাইসীর ও মীযান): 6 Male (বালক শাখা), 4 Female (বালিকা শাখা)
    // Class 4 (হেদায়াতুন্নাহু): 7 Male, 3 Female
    const classGenderPlan = [
      ["Male", "Male", "Male", "Male", "Male", "Male", "Female", "Female", "Female", "Female"],
      ["Male", "Male", "Male", "Male", "Male", "Male", "Female", "Female", "Female", "Female"],
      ["Male", "Male", "Male", "Male", "Male", "Male", "Male", "Male", "Male", "Male"],
      ["Male", "Male", "Male", "Male", "Male", "Male", "Female", "Female", "Female", "Female"],
      ["Male", "Male", "Male", "Male", "Male", "Male", "Male", "Female", "Female", "Female"],
    ];

    let maleCursor = 0;
    let femaleCursor = 0;
    const studentDocs = [];

    for (let cIdx = 0; cIdx < classDocs.length; cIdx++) {
      const cls = classDocs[cIdx];
      const classIdStr = cls._id.toString();

      for (let rIdx = 0; rIdx < 10; rIdx++) {
        const globalIdx = cIdx * 10 + rIdx;
        const gender = classGenderPlan[cIdx][rIdx];
        const firstName =
          gender === "Male"
            ? MALE_STUDENT_NAMES[maleCursor++]
            : FEMALE_STUDENT_NAMES[femaleCursor++];

        // First 38 students map 1-to-1 to parents; remaining 12 are siblings in families 0..11
        const parentDoc = parentDocs[globalIdx < 38 ? globalIdx : globalIdx - 38];

        // Section assignment
        let sectionIdStr = cls.sections[0]._id.toString();
        if (cIdx === 3 && gender === "Female" && cls.sections[1]) {
          sectionIdStr = cls.sections[1]._id.toString();
        }

        // Age appropriate DOB per class
        const baseBirthYear = [2019, 2017, 2014, 2013, 2011][cIdx];
        const dobMonth = String(((globalIdx * 3) % 12) + 1).padStart(2, "0");
        const dobDay = String(((globalIdx * 7) % 27) + 1).padStart(2, "0");
        const dateOfBirth = `${baseBirthYear}-${dobMonth}-${dobDay}`;

        const studentCode = `JM-${currentYear}-${String(globalIdx + 1).padStart(3, "0")}`;
        const rollNumber = String(rIdx + 1).padStart(2, "0");

        const photo = generatePortraitSvg({
          seed: 500 + globalIdx,
          category: gender === "Female" ? "student_female" : "student_male",
          labelInitials: studentCode,
        });

        // Boarding for Hifz (all 10) + half of Kitab students (12 more) = 22 residential/lillah students
        const isBoarding = cIdx === 2 || (cIdx >= 3 && rIdx < 6);
        const isLillah = isBoarding && rIdx % 4 === 3;
        const boardingCfg = isBoarding
          ? {
              enrolled: true,
              residential_type: isLillah ? "Lillah" : "Residential",
              meal_plan_id: isLillah ? "lillah_free" : "full_3_meals",
              monthly_fee: isLillah ? 0 : 3500,
              waiver_percent: isLillah ? 100 : 0,
              billing_mode: "Fixed",
            }
          : {
              enrolled: false,
              residential_type: "Non-Residential",
              meal_plan_id: "full_3_meals",
              monthly_fee: 0,
              waiver_percent: 0,
              billing_mode: "Fixed",
            };

        // Transport for 10 non-boarding students
        const usesTransport = !isBoarding && globalIdx % 3 === 0;
        const routePicked = routesList[globalIdx % 2];
        const stopIdx = globalIdx % 3;
        const transportCfg = usesTransport
          ? {
              required: true,
              route_id: routePicked._id.toString(),
              route: routePicked.route_name,
              stoppage: routePicked.stops[stopIdx],
              trip_type: "Both",
              monthly_fee: routePicked.fees[stopIdx],
              waiver_percent: 0,
            }
          : {
              required: false,
              route: "",
              route_id: "",
              stoppage: "",
              trip_type: "Both",
              monthly_fee: 0,
              waiver_percent: 0,
            };

        const studentUserRes = await db.collection("users").insertOne({
          username: studentCode,
          name: firstName,
          email: `student${globalIdx + 1}.demo@madrasasheba.com`,
          phone: parentDoc.contact,
          password: staffDefaultPassHash,
          role: "student",
          avatar: photo,
          photo: photo,
          madrasa_id: madrasaOid,
          created_at: now + globalIdx,
          updated_at: now + globalIdx,
        });

        const studentPayload = {
          firstName,
          gender,
          dateOfBirth,
          bloodGroup: BLOOD_GROUPS[globalIdx % BLOOD_GROUPS.length],
          guardian_id: parentDoc._id,
          class_id: classIdStr,
          section_id: sectionIdStr,
          roll_number: rollNumber,
          student_id: studentCode,
          photo,
          academicYear: String(currentYear),
          admissionDate: `${currentYear}-01-05`,
          admissionStatus: "Active",
          userId: studentUserRes.insertedId,
          madrasa_id: madrasaOid,
          hostel: {
            required: isBoarding,
            roomType: isBoarding ? `রুম-${cIdx + 1}0${(rIdx % 3) + 1}` : "",
          },
          boarding: boardingCfg,
          transport: transportCfg,
          fees: {},
          pendingDue: 0,
          note: isLillah ? "লিল্লাহ বোর্ডিং স্কলারশিপ প্রাপ্ত" : "",
          created_at: now + globalIdx,
          updated_at: now + globalIdx,
        };

        const stInsert = await db.collection("students").insertOne(studentPayload);
        await db.collection("users").updateOne(
          { _id: studentUserRes.insertedId },
          { $set: { reference_id: stInsert.insertedId } }
        );

        const fullStudent = { _id: stInsert.insertedId, ...studentPayload };
        await syncStudentBoardingFromAdmission(db, madrasaStr, fullStudent);
        await syncStudentTransportFromAdmission(db, madrasaStr, fullStudent);
        studentDocs.push(fullStudent);
      }
    }
    console.log(`Created ${studentDocs.length} Students (100% with photos & logins)`);

    // ------------------------------------------------------------------------
    // 9. BOARDING SCHEDULES, BAZAR, MEAL LOGS & HIFZ DAILY ENTRIES
    // ------------------------------------------------------------------------
    await ensureDefaultSchedules(db, madrasaStr);
    await db.collection("boarding_bazar").insertMany([
      {
        madrasa_id: madrasaOid,
        date: getBDDateStr(-2),
        item_name: "মিনিকেট চাল (৫০ কেজি বস্তা)",
        category: "Dry",
        quantity: 100,
        unit: "kg",
        unit_price: 72,
        total_cost: 7200,
        buyer_name: "হাফেজ বেলাল হোসাইন",
        notes: "মাসিক বোর্ডিং বাজার",
        created_at: now,
        updated_at: now,
      },
      {
        madrasa_id: madrasaOid,
        date: getBDDateStr(-1),
        item_name: "রুই মাছ ও শাকসবজি",
        category: "Fresh",
        quantity: 25,
        unit: "kg",
        unit_price: 280,
        total_cost: 7000,
        buyer_name: "মোঃ তারেক আজিজ",
        notes: "দৈনিক কাঁচাবাজার",
        created_at: now,
        updated_at: now,
      },
      {
        madrasa_id: madrasaOid,
        date: todayStr,
        item_name: "মসুর ডাল, তেল ও মসলা",
        category: "Dry",
        quantity: 30,
        unit: "kg",
        unit_price: 160,
        total_cost: 4800,
        buyer_name: "মোঃ তারেক আজিজ",
        notes: "সাপ্তাহিক বাজার",
        created_at: now,
        updated_at: now,
      },
    ]);

    // Hifz Settings + Daily Entries for all 10 Hifz students (last 5 days)
    const hifzClassId = classDocs[2]._id.toString();
    await db.collection("hifz_settings").insertOne({
      madrasa_id: madrasaOid,
      hifz_class_ids: [hifzClassId],
      updated_at: now,
      created_at: now,
    });

    const hifzStudents = studentDocs.filter((s) => s.class_id === hifzClassId);
    const hifzEntries = [];
    for (let dOffset = -4; dOffset <= 0; dOffset++) {
      const dStr = getBDDateStr(dOffset);
      for (let idx = 0; idx < hifzStudents.length; idx++) {
        const st = hifzStudents[idx];
        const paraNum = 5 + ((idx * 2) % 22);
        const pageNum = 4 + ((idx + dOffset + 10) % 16);
        hifzEntries.push({
          madrasa_id: madrasaOid,
          student_id: st._id.toString(),
          class_id: hifzClassId,
          section_id: st.section_id,
          date: dStr,
          attendance: idx === 8 && dOffset === -1 ? "ছুটি" : "উপস্থিত",
          sabak: { para: String(paraNum), page: `${pageNum} - ${pageNum + 1}`, amount: "২ পৃষ্ঠা", mistakes: idx % 3 },
          sat_sabak: { para: String(paraNum), page: `১ - ${pageNum}`, amount: "অর্ধ পারা", mistakes: idx % 2 },
          amukhta: { para: String(Math.max(1, paraNum - 2)), page: "সম্পূর্ণ", amount: "১ পারা", mistakes: (idx + 1) % 3 },
          daily_tilawat: "১ পারা তিলাওয়াত সম্পন্ন",
          teacher_signature: "হাফেজ ক্বারী আব্দুর রহমান",
          created_at: now,
          updated_at: now,
        });
      }
    }
    await db.collection("hifz_daily_entries").insertMany(hifzEntries);

    // ------------------------------------------------------------------------
    // 10. GRADES, EXAM NAMES, EXAMS, EXAM SCHEDULES & 500 RESULTS
    // ------------------------------------------------------------------------
    const gradeDefs = [
      { name: "A+", grade_name: "A+", grade_point: 5.0, min_marks: 80, max_marks: 100, mark_from: 80, mark_upto: 100, remarks: "মুমতাজ (অসাধারণ)" },
      { name: "A", grade_name: "A", grade_point: 4.0, min_marks: 70, max_marks: 79, mark_from: 70, mark_upto: 79, remarks: "জায়্যিদ জিদ্দান (খুব ভালো)" },
      { name: "A-", grade_name: "A-", grade_point: 3.5, min_marks: 60, max_marks: 69, mark_from: 60, mark_upto: 69, remarks: "জায়্যিদ (ভালো)" },
      { name: "B", grade_name: "B", grade_point: 3.0, min_marks: 50, max_marks: 59, mark_from: 50, mark_upto: 59, remarks: "মাকবূল (সন্তোষজনক)" },
      { name: "C", grade_name: "C", grade_point: 2.0, min_marks: 40, max_marks: 49, mark_from: 40, mark_upto: 49, remarks: "উত্তীর্ণ" },
      { name: "D", grade_name: "D", grade_point: 1.0, min_marks: 33, max_marks: 39, mark_from: 33, mark_upto: 39, remarks: "সাধারণ উত্তীর্ণ" },
      { name: "F", grade_name: "F", grade_point: 0.0, min_marks: 0, max_marks: 32, mark_from: 0, mark_upto: 32, remarks: "রাসিব (অকৃতকার্য)" },
    ];
    const gradeRes = await db.collection("grades").insertMany(
      gradeDefs.map((g) => ({ ...g, madrasa_id: madrasaStr, created_at: now, updated_at: now }))
    );
    const insertedGrades = Object.values(gradeRes.insertedIds).map((id, idx) => ({ _id: id, ...gradeDefs[idx] }));

    const examNameDefs = [
      { name: `প্রথম সাময়িক পরীক্ষা ${currentYear}`, status: "active", start: `${currentYear}-04-10`, end: `${currentYear}-04-18`, examStatus: "Completed" },
      { name: `অর্ধবার্ষিক পরীক্ষা ${currentYear}`, status: "active", start: `${currentYear}-08-15`, end: `${currentYear}-08-24`, examStatus: "Completed" },
      { name: `বার্ষিক পরীক্ষা ${currentYear}`, status: "active", start: getBDDateStr(10), end: getBDDateStr(20), examStatus: "Scheduled" },
    ];

    const examNameDocs = [];
    for (const en of examNameDefs) {
      const enInsert = await db.collection("exam_names").insertOne({
        name: en.name,
        status: en.status,
        madrasa_id: madrasaStr,
        created_at: now,
        updated_at: now,
      });
      examNameDocs.push({ _id: enInsert.insertedId, ...en });
    }

    // Create `exams` records for each class & exam term
    const examDocs = [];
    for (const en of examNameDocs) {
      for (const cls of classDocs) {
        examDocs.push({
          exam_name_id: en._id.toString(),
          class_id: cls._id.toString(),
          academic_year: String(currentYear),
          start_date: new Date(en.start),
          end_date: new Date(en.end),
          status: en.examStatus,
          remarks: `${en.name} - ${cls.name}`,
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        });
      }
    }
    await db.collection("exams").insertMany(examDocs);

    // Create `exam_schedules` for Half Yearly (Completed) and Annual Exam (Upcoming)
    // Note: Admin ExamScheduleList & AdmitCard & Tabulation use exam_names._id as exam_id
    const scheduleDocs = [];
    const examTermsForSchedule = [
      { examName: examNameDocs[1], baseOffset: -90 },
      { examName: examNameDocs[2], baseOffset: 10 },
    ];
    for (const term of examTermsForSchedule) {
      for (let cIdx = 0; cIdx < classDocs.length; cIdx++) {
        const cls = classDocs[cIdx];
        const subs = subjectsByClass[cls._id.toString()];
        for (let sIdx = 0; sIdx < subs.length; sIdx++) {
          scheduleDocs.push({
            exam_id: term.examName._id.toString(),
            class_id: cls._id.toString(),
            subject_id: subs[sIdx]._id.toString(),
            exam_date: new Date(getBDDateStr(term.baseOffset + sIdx * 2)),
            start_time: "09:30",
            end_time: "12:00",
            room_no: `হল রুম-০${cIdx + 1}`,
            full_marks: 100,
            pass_marks: 33,
            madrasa_id: madrasaStr,
            created_at: now,
            updated_at: now,
          });
        }
      }
    }
    await db.collection("exam_schedules").insertMany(scheduleDocs);

    // Create `results` for ALL 50 students across First Term & Half Yearly (50 * 5 * 2 = 500 results)
    const resultDocs = [];
    const completedExamNames = [examNameDocs[0], examNameDocs[1]];
    for (let eIdx = 0; eIdx < completedExamNames.length; eIdx++) {
      const en = completedExamNames[eIdx];
      for (let stIdx = 0; stIdx < studentDocs.length; stIdx++) {
        const st = studentDocs[stIdx];
        const subs = subjectsByClass[st.class_id];
        for (let sIdx = 0; sIdx < subs.length; sIdx++) {
          // Deterministic realistic score distribution:
          // Top performers (roll 1-2): 82-97
          // Strong students (roll 3-6): 68-86
          // Mid students (roll 7-9): 48-72
          // Roll 10 (last student in class 0 & 3) has one 28 mark to test Fail logic realistically
          const rollNum = parseInt(st.roll_number, 10);
          let marks;
          if (rollNum <= 2) {
            marks = 82 + ((stIdx * 3 + sIdx * 5 + eIdx * 2) % 16);
          } else if (rollNum <= 6) {
            marks = 68 + ((stIdx * 7 + sIdx * 4 + eIdx * 3) % 19);
          } else if (rollNum <= 9) {
            marks = 48 + ((stIdx * 5 + sIdx * 6 + eIdx * 4) % 25);
          } else if (sIdx === 1 && (stIdx === 9 || stIdx === 39)) {
            marks = 28;
          } else {
            marks = 40 + ((stIdx * 3 + sIdx * 7 + eIdx * 2) % 24);
          }

          const matchedGrade = insertedGrades.find((g) => marks >= g.min_marks && marks <= g.max_marks) || insertedGrades[6];
          resultDocs.push({
            student_id: st._id.toString(),
            exam_id: en._id.toString(),
            subject_id: subs[sIdx]._id.toString(),
            class_id: st.class_id,
            marks_obtained: marks,
            total_marks: 100,
            grade_id: matchedGrade._id.toString(),
            remarks: matchedGrade.remarks,
            madrasa_id: madrasaStr,
            created_at: now + eIdx * 1000,
            updated_at: now + eIdx * 1000,
          });
        }
      }
    }
    await db.collection("results").insertMany(resultDocs);
    console.log(`Created ${examNameDocs.length} Exam Terms, ${examDocs.length} Exams, ${scheduleDocs.length} Exam Schedules, ${resultDocs.length} Results`);

    // ------------------------------------------------------------------------
    // 11. ATTENDANCE (7 DAYS FOR ALL 50 STUDENTS + 12 STAFF)
    // ------------------------------------------------------------------------
    const attendanceDocs = [];
    for (let dayOffset = -6; dayOffset <= 0; dayOffset++) {
      const dateObj = new Date(`${getBDDateStr(dayOffset)}T09:00:00+06:00`);
      for (let stIdx = 0; stIdx < studentDocs.length; stIdx++) {
        const st = studentDocs[stIdx];
        const mod = (stIdx + Math.abs(dayOffset) * 3) % 20;
        const status = mod === 0 ? "Absent" : mod === 1 ? "Late" : "Present";
        attendanceDocs.push({
          type: "student",
          madrasa_id: madrasaStr,
          class_id: st.class_id,
          section_id: st.section_id,
          student_id: st._id.toString(),
          date: dateObj,
          status,
          remarks: status === "Absent" ? "অভিভাবক অবহিত" : "",
          takenBy: "মাওলানা মাহমুদুল হাসান",
          created_at: now,
          updated_at: now,
        });
      }
      for (let empIdx = 0; empIdx < staffDocs.length; empIdx++) {
        const emp = staffDocs[empIdx];
        const isLate = empIdx === 8 && dayOffset === -2;
        attendanceDocs.push({
          type: "staff",
          madrasa_id: madrasaStr,
          staff_id: emp._id.toString(),
          date: dateObj,
          status: isLate ? "Late" : "Present",
          checkIn: isLate ? "08:35" : "07:55",
          checkOut: "16:00",
          remarks: "",
          takenBy: "মাওলানা মুফতি আব্দুল করিম",
          created_at: now,
          updated_at: now,
        });
      }
    }
    await db.collection("attendance").insertMany(attendanceDocs);

    // ------------------------------------------------------------------------
    // 12. HOMEWORK ASSIGNMENTS (10 ITEMS)
    // ------------------------------------------------------------------------
    const hwDocs = [];
    for (let cIdx = 0; cIdx < classDocs.length; cIdx++) {
      const cls = classDocs[cIdx];
      const subs = subjectsByClass[cls._id.toString()];
      for (let h = 0; h < 2; h++) {
        const sub = subs[h];
        const teacher = staffDocs[sub.teacherIdx];
        hwDocs.push({
          class_id: cls._id.toString(),
          section_id: cls.sections[0]._id.toString(),
          subject_id: sub._id.toString(),
          teacher_id: teacher._id.toString(),
          title: `${sub.name} — অনুশীলনী ${h + 1} ও মুখস্থ পাঠ`,
          description: `আগামী ক্লাসে ${sub.name} বিষয়ের নির্ধারিত অংশ সুন্দরভাবে খাতায় লিখে এবং মুখস্থ করে আনতে হবে।`,
          assignedDate: new Date(getBDDateStr(-1)),
          dueDate: new Date(getBDDateStr(2 + h)),
          attachment: "",
          status: "active",
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        });
      }
    }
    await db.collection("homework").insertMany(hwDocs);

    // ------------------------------------------------------------------------
    // 13. ACCOUNTS, FEE TYPES, FEE HEADS, FEE SETUPS, STUDENT FEES, TRANSACTIONS
    // ------------------------------------------------------------------------
    const cashAccRes = await db.collection("accounts").insertOne({
      name: "মেইন ক্যাশ (মাদ্রাসা অফিস)",
      type: "Cash",
      account_number: "",
      bank_name: "",
      branch_name: "",
      balance: 185000,
      status: "Active",
      description: "দৈনিক নগদ আয় ও ব্যয় হিসাব",
      madrasa_id: madrasaStr,
      created_at: now,
      updated_at: now,
    });
    const bankAccRes = await db.collection("accounts").insertOne({
      name: "ইসলামী ব্যাংক বাংলাদেশ পিএলসি",
      type: "Bank",
      account_number: "20502130200451908",
      bank_name: "Islami Bank Bangladesh PLC",
      branch_name: "Mohammadpur Branch",
      balance: 420000,
      status: "Active",
      description: "প্রতিষ্ঠানের মূল ব্যাংক হিসাব",
      madrasa_id: madrasaStr,
      created_at: now,
      updated_at: now,
    });
    const bkashAccRes = await db.collection("accounts").insertOne({
      name: "বিকাশ মার্চেন্ট একাউন্ট",
      type: "Mobile Banking",
      account_number: "01711000000",
      bank_name: "bKash",
      branch_name: "Merchant",
      balance: 64500,
      status: "Active",
      description: "অনলাইন ফি ও অনুদান সংগ্রহ",
      madrasa_id: madrasaStr,
      created_at: now,
      updated_at: now,
    });

    await db.collection("fee_types").insertMany([
      { name: "ভর্তি ফি", pay_type: "On Time", status: "active", madrasa_id: madrasaStr, created_at: now },
      { name: "মাসিক বেতন", pay_type: "Monthly", status: "active", madrasa_id: madrasaStr, created_at: now },
      { name: "পরীক্ষার ফি", pay_type: "Annual", status: "active", madrasa_id: madrasaStr, created_at: now },
    ]);

    const tuitionHeadRes = await db.collection("fee_heads").insertOne({
      name: "মাসিক বেতন (টিউশন ফি)",
      type: "Monthly",
      description: "প্রতি মাসের নিয়মিত বেতন",
      madrasa_id: madrasaStr,
      created_at: now,
    });
    const examHeadRes = await db.collection("fee_heads").insertOne({
      name: "পরীক্ষার ফি",
      type: "Per Exam",
      description: "সাময়িক ও বার্ষিক পরীক্ষা ফি",
      madrasa_id: madrasaStr,
      created_at: now,
    });

    const feeSetupsByClass = {};
    for (const cls of classDocs) {
      const setupRes = await db.collection("fee_setups").insertOne({
        head_id: tuitionHeadRes.insertedId.toString(),
        class_id: cls._id.toString(),
        amount: cls.tuitionFee,
        madrasa_id: madrasaStr,
        updated_at: now,
      });
      await db.collection("fee_setups").insertOne({
        head_id: examHeadRes.insertedId.toString(),
        class_id: cls._id.toString(),
        amount: 300,
        madrasa_id: madrasaStr,
        updated_at: now,
      });
      feeSetupsByClass[cls._id.toString()] = { setupId: setupRes.insertedId.toString(), amount: cls.tuitionFee };
    }

    // Generate invoices (`student_fees`) for the previous month (Paid) and current month (70% Paid, 30% Unpaid/Partial)
    const prevMonthName = getBDMonthName(currentMonthIdx - 1);
    const currMonthName = getBDMonthName(currentMonthIdx);
    const prevMonthYear = currentMonthIdx === 0 ? String(currentYear - 1) : String(currentYear);

    const studentFeeDocs = [];
    const txDocs = [];
    let totalCollectedPrev = 0;
    let totalCollectedCurr = 0;

    for (let idx = 0; idx < studentDocs.length; idx++) {
      const st = studentDocs[idx];
      const feeCfg = feeSetupsByClass[st.class_id];
      const amount = feeCfg.amount;

      // Previous month: all paid
      studentFeeDocs.push({
        student_id: st._id.toString(),
        madrasa_id: madrasaStr,
        class_id: st.class_id,
        fee_setup_id: feeCfg.setupId,
        head_name: "মাসিক বেতন (টিউশন ফি)",
        month: prevMonthName,
        year: prevMonthYear,
        amount,
        discount: 0,
        paid_amount: amount,
        status: "Paid",
        transaction_ids: [],
        created_at: now - 30 * 86400000,
        updated_at: now - 25 * 86400000,
      });
      totalCollectedPrev += amount;

      // Current month: 35 paid, 5 partial, 10 unpaid
      let paidAmt = amount;
      let feeStatus = "Paid";
      if (idx >= 40) {
        paidAmt = 0;
        feeStatus = "Unpaid";
      } else if (idx >= 35) {
        paidAmt = Math.round(amount / 2);
        feeStatus = "Partial";
      }

      studentFeeDocs.push({
        student_id: st._id.toString(),
        madrasa_id: madrasaStr,
        class_id: st.class_id,
        fee_setup_id: feeCfg.setupId,
        head_name: "মাসিক বেতন (টিউশন ফি)",
        month: currMonthName,
        year: String(currentYear),
        amount,
        discount: 0,
        paid_amount: paidAmt,
        status: feeStatus,
        transaction_ids: [],
        created_at: now - 5 * 86400000,
        updated_at: now,
      });
      totalCollectedCurr += paidAmt;

      const dueLeft = amount - paidAmt;
      if (dueLeft > 0) {
        await db.collection("students").updateOne(
          { _id: st._id },
          { $set: { pendingDue: dueLeft } }
        );
      }
    }
    await db.collection("student_fees").insertMany(studentFeeDocs);

    // Salary setups + Salary payments for last month for all 12 staff
    const prevMonthNumber = currentMonthIdx === 0 ? 12 : currentMonthIdx;
    let totalSalaryExpense = 0;
    for (const emp of staffDocs) {
      const sDef = emp.salaryDef;
      const totalSal =
        sDef.basic_salary +
        sDef.house_rent +
        sDef.medical_allowance +
        sDef.transport_allowance +
        sDef.other_allowance;
      const setupInsert = await db.collection("salary_setups").insertOne({
        madrasa_id: madrasaOid,
        staff_id: emp._id,
        basic_salary: sDef.basic_salary,
        house_rent: sDef.house_rent,
        medical_allowance: sDef.medical_allowance,
        transport_allowance: sDef.transport_allowance,
        other_allowance: sDef.other_allowance,
        total_salary: totalSal,
        effective_from: new Date(`${currentYear}-01-01`),
        status: "active",
        created_at: now,
        updated_at: now,
      });

      await db.collection("salary_payments").insertOne({
        madrasa_id: madrasaOid,
        staff_id: emp._id,
        salary_setup_id: setupInsert.insertedId,
        month: prevMonthNumber,
        year: parseInt(prevMonthYear, 10),
        gross_salary: totalSal,
        deductions: 0,
        net_salary: totalSal,
        payment_date: new Date(getBDDateStr(-10)),
        payment_method: emp.paymentDetails.method === "Bank" ? "Bank" : "Mobile Banking",
        transaction_id: `SAL-${prevMonthYear}-${emp.employeeID}`,
        note: `${prevMonthName} মাসের বেতন পরিশোধ`,
        status: "paid",
        created_at: now,
        updated_at: now,
      });
      totalSalaryExpense += totalSal;
    }

    // Monthly Income & Expense transactions across 6 recent months so Mohtamim charts look rich
    for (let mOff = -5; mOff <= 0; mOff++) {
      const dt = new Date(currentYear, currentMonthIdx + mOff, 12);
      txDocs.push(
        {
          type: "Income",
          category: "Fee Collection",
          account_id: cashAccRes.insertedId.toString(),
          amount: mOff === 0 ? totalCollectedCurr : totalCollectedPrev + (mOff + 6) * 2500,
          date: dt,
          description: `${getBDMonthName(currentMonthIdx + mOff)} মাসের ছাত্র বেতন আদায়`,
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        },
        {
          type: "Income",
          category: "Donation",
          account_id: bankAccRes.insertedId.toString(),
          amount: 45000 + Math.abs(mOff) * 5000,
          date: new Date(currentYear, currentMonthIdx + mOff, 18),
          description: "মাদ্রাসা লিল্লাহ ফান্ড ও সাধারণ অনুদান",
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        },
        {
          type: "Expense",
          category: "Salary",
          account_id: bankAccRes.insertedId.toString(),
          amount: Math.round(totalSalaryExpense * 0.45),
          date: new Date(currentYear, currentMonthIdx + mOff, 5),
          description: "শিক্ষক ও কর্মচারীদের মাসিক সম্মানী",
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        },
        {
          type: "Expense",
          category: "Utility",
          account_id: bkashAccRes.insertedId.toString(),
          amount: 12500 + Math.abs(mOff) * 800,
          date: new Date(currentYear, currentMonthIdx + mOff, 20),
          description: "বিদ্যুৎ, গ্যাস, পানি ও ইন্টারনেট বিল",
          madrasa_id: madrasaStr,
          created_at: now,
          updated_at: now,
        }
      );
    }
    await db.collection("transactions").insertMany(txDocs);

    // ------------------------------------------------------------------------
    // 14. LIBRARY BOOKS & BOOK ISSUES
    // ------------------------------------------------------------------------
    const bookDefs = [
      { title: "সহীহ বুখারী শরীফ (১ম খণ্ড)", author: "ইমাম বুখারী (রহ.)", isbn: "ISBN-978-01", category: "Hadith", quantity: 15, shelf_location: "আলমারি-০১" },
      { title: "সহীহ মুসলিম শরীফ", author: "ইমাম মুসলিম (রহ.)", isbn: "ISBN-978-02", category: "Hadith", quantity: 12, shelf_location: "আলমারি-০১" },
      { title: "তাফসীরে ইবনে কাসীর", author: "হাফেজ ইবনে কাসীর (রহ.)", isbn: "ISBN-978-03", category: "Tafsir", quantity: 10, shelf_location: "আলমারি-০২" },
      { title: "মুখতাসারুল কুদূরী", author: "ইমাম কুদূরী (রহ.)", isbn: "ISBN-978-04", category: "Fiqh", quantity: 20, shelf_location: "আলমারি-০৩" },
      { title: "মীযানুস সরফ ও মুনশাঈব", author: "দারুল উলুম দেওবন্দ", isbn: "ISBN-978-05", category: "Arabic Grammar", quantity: 25, shelf_location: "আলমারি-০৪" },
      { title: "হেদায়াতুন্নাহু", author: "আল্লামা সিরাজুদ্দীন (রহ.)", isbn: "ISBN-978-06", category: "Arabic Grammar", quantity: 18, shelf_location: "আলমারি-০৪" },
      { title: "রিয়াদুস সালেহীন", author: "ইমাম নববী (রহ.)", isbn: "ISBN-978-07", category: "Hadith", quantity: 14, shelf_location: "আলমারি-০২" },
      { title: "সীরাতুন্নবী (সা.)", author: "আল্লামা শিবলী নোমানী (রহ.)", isbn: "ISBN-978-08", category: "Seerah", quantity: 10, shelf_location: "আলমারি-০৫" },
      { title: "নূরুল আনওয়ার", author: "মোল্লা জিউন (রহ.)", isbn: "ISBN-978-09", category: "Usul al-Fiqh", quantity: 12, shelf_location: "আলমারি-০৩" },
      { title: "বেহেশতী জেওর", author: "হাকীমুল উম্মত আশরাফ আলী থানভী (রহ.)", isbn: "ISBN-978-10", category: "Fiqh", quantity: 16, shelf_location: "আলমারি-০৫" },
    ];
    const bookRes = await db.collection("books").insertMany(
      bookDefs.map((b) => ({
        ...b,
        available_qty: b.quantity - 1,
        description: `${b.title} — মাদ্রাসা কেন্দ্রীয় কুতুবখানার সংরক্ষিত কিতাব`,
        madrasa_id: madrasaStr,
        created_at: now,
        updated_at: now,
      }))
    );
    const bookIds = Object.values(bookRes.insertedIds);
    const issueDocs = [];
    for (let i = 0; i < 6; i++) {
      const targetStudent = studentDocs[30 + i];
      issueDocs.push({
        book_id: bookIds[i].toString(),
        user_type: "Student",
        student_id: targetStudent._id.toString(),
        issue_date: new Date(getBDDateStr(-4)),
        due_date: new Date(getBDDateStr(10)),
        status: i < 4 ? "Issued" : "Returned",
        remarks: "পড়াশোনার জন্য ইস্যুকৃত",
        madrasa_id: madrasaStr,
        created_at: now,
        updated_at: now,
      });
    }
    await db.collection("book_issues").insertMany(issueDocs);

    // ------------------------------------------------------------------------
    // 15. PORTAL SETTINGS & PRINT TEMPLATES
    // ------------------------------------------------------------------------
    await db.collection("portal_settings").insertOne({
      madrasa_id: madrasaOid,
      theme: {
        primary: "#1C7D5A",
        primaryDark: "#123628",
        primaryLight: "#e8f5f0",
        secondary: "#EAB33C",
        secondaryDark: "#c99327",
      },
      branding: {
        name: "জামিয়া ইসলামিয়া দারুল উলুম (ডেমো)",
        englishName: "Jamia Islamia Darul Uloom",
        englishLocation: "42/B Masjid Road, Mohammadpur, Dhaka-1207",
        arabicName: "الجامعة الإسلامية دار العلوم",
        arabicLocation: "محمد بور، داكا، بنغلاديش",
        tagline: "কুরআন-সুন্নাহ ও আধুনিক শিক্ষার সমন্বয়ে আদর্শ মানুষ গড়ার নির্ভরযোগ্য প্রতিষ্ঠান",
        logo: madrasaLogo,
        footerLogo: madrasaLogo,
      },
      contact: {
        phone: "01711000000",
        email: DEMO_ADMIN_EMAIL,
        address: "৪২/বি মসজিদ রোড, মোহাম্মদপুর, ঢাকা-১২০৭",
        officeHours: "শনিবার - বৃহস্পতিবার (সকাল ৮টা থেকে বিকাল ৫টা)",
        phoneHours: "সকাল ৯টা হতে রাত ৯টা",
      },
      profile: {
        institutionName: "জামিয়া ইসলামিয়া দারুল উলুম (ডেমো)",
        slogan: "দ্বীনি ও জাগতিক শিক্ষার অনন্য সমন্বয়",
        address: "৪২/বি মসজিদ রোড, মোহাম্মদপুর, ঢাকা-১২০৭",
        email: DEMO_ADMIN_EMAIL,
        phone: "01711000000",
        adminName: "মাওলানা মুফতি আব্দুল করিম",
        adminPhoto: adminPhoto,
        designation: "মুহতামিম / অধ্যক্ষ",
      },
      hero: {
        badge: "ভর্তি চলছে ২০২৬ শিক্ষাবর্ষ",
        title: "জামিয়া ইসলামিয়া দারুল উলুম",
        subtitle: "যোগ্য আলেম, হাফেজে কুরআন ও আদর্শ নাগরিক গঠনে নূরানী, নাজেরা, হিফজ ও কিতাব বিভাগে সুশৃঙ্খল পাঠদান ও আবাসিক ব্যবস্থা।",
      },
      about: {
        title: "আমাদের মাদ্রাসা সম্পর্কে",
        description: "২০১৫ সালে প্রতিষ্ঠিত জামিয়া ইসলামিয়া দারুল উলুম অভিজ্ঞ মুহাদ্দিস, মুফতি ও হাফেজে কুরআন শিক্ষকমণ্ডলীর তত্ত্বাবধানে পরিচালিত একটি মানসম্মত দ্বীনি শিক্ষা প্রতিষ্ঠান। এখানে নূরানী, নাজেরা, হিফজুল কুরআন এবং কিতাব বিভাগের পাশাপাশি বাংলা, ইংরেজি ও গণিত পাঠদান করা হয়।",
        principalMessage: "সুশিক্ষা ও আমলি জিন্দেগি গঠনের মাধ্যমে শিক্ষার্থীদের দুনিয়া ও আখিরাতের কল্যাণ নিশ্চিত করাই আমাদের মূল লক্ষ্য।",
      },
      created_at: now,
      updated_at: now,
    });

    await db.collection("print_templates").insertMany([
      {
        madrasa_id: madrasaOid,
        category: "id_card",
        target_type: "student",
        name: "ডিফল্ট শিক্ষার্থী আইডি কার্ড (এমারেল্ড)",
        title: "জামিয়া ইসলামিয়া দারুল উলুম",
        arabic_title: "الجامعة الإسلامية دار العلوم",
        subtitle: "শিক্ষার্থী পরিচয়পত্র",
        preset_key: "emerald_mihrab",
        layout: "vertical",
        primary_color: "#123628",
        secondary_color: "#1C7D5A",
        accent_color: "#EAB33C",
        show_photo: true,
        show_qr: true,
        show_back_side: true,
        is_default: true,
        status: "active",
        created_at: now,
        updated_at: now,
      },
      {
        madrasa_id: madrasaOid,
        category: "admit_card",
        target_type: "student",
        name: "ডিফল্ট পরীক্ষার প্রবেশপত্র",
        title: "জামিয়া ইসলামিয়া দারুল উলুম",
        arabic_title: "الجامعة الإسلامية دار العلوم",
        subtitle: "পরীক্ষার প্রবেশপত্র",
        preset_key: "emerald_mihrab",
        layout: "portrait",
        primary_color: "#123628",
        secondary_color: "#1C7D5A",
        accent_color: "#EAB33C",
        show_photo: true,
        show_subject_table: true,
        show_room_no: true,
        show_seat_no: true,
        is_default: true,
        status: "active",
        created_at: now,
        updated_at: now,
      },
    ]);

    // ------------------------------------------------------------------------
    // 16. FINAL VERIFICATION
    // ------------------------------------------------------------------------
    const filter = { $in: [madrasaOid, madrasaStr] };
    const [
      studentCount,
      studentsWithPhoto,
      staffCount,
      staffWithPhoto,
      parentCount,
      parentsWithPhoto,
      classCount,
      sectionCount,
      subjectCount,
      routineCount,
      examNameCount,
      examCount,
      scheduleCount,
      gradeCount,
      resultCount,
      attendanceCount,
      studentFeeCount,
      txCount,
      boardingCount,
      transportCount,
      hifzEntryCount,
      bookCount,
    ] = await Promise.all([
      db.collection("students").countDocuments({ madrasa_id: filter }),
      db.collection("students").countDocuments({ madrasa_id: filter, photo: { $regex: /^data:image\// } }),
      db.collection("staff").countDocuments({ madrasa_id: filter }),
      db.collection("staff").countDocuments({ madrasa_id: filter, photo: { $regex: /^data:image\// } }),
      db.collection("parents").countDocuments({ madrasa_id: filter }),
      db.collection("parents").countDocuments({ madrasa_id: filter, fatherPhoto: { $regex: /^data:image\// }, motherPhoto: { $regex: /^data:image\// } }),
      db.collection("classes").countDocuments({ madrasa_id: filter }),
      db.collection("sections").countDocuments({ madrasa_id: filter }),
      db.collection("subjects").countDocuments({ madrasa_id: filter }),
      db.collection("class_routines").countDocuments({ madrasa_id: filter }),
      db.collection("exam_names").countDocuments({ madrasa_id: filter }),
      db.collection("exams").countDocuments({ madrasa_id: filter }),
      db.collection("exam_schedules").countDocuments({ madrasa_id: filter }),
      db.collection("grades").countDocuments({ madrasa_id: filter }),
      db.collection("results").countDocuments({ madrasa_id: filter }),
      db.collection("attendance").countDocuments({ madrasa_id: filter }),
      db.collection("student_fees").countDocuments({ madrasa_id: filter }),
      db.collection("transactions").countDocuments({ madrasa_id: filter }),
      db.collection("boarding_students").countDocuments({ madrasa_id: filter }),
      db.collection("transport_students").countDocuments({ madrasa_id: filter }),
      db.collection("hifz_daily_entries").countDocuments({ madrasa_id: filter }),
      db.collection("books").countDocuments({ madrasa_id: filter }),
    ]);

    console.log("\n=== DEMO MADRASA SEED SUMMARY ===");
    console.log({
      madrasaName: madrasaDoc.name,
      madrasaCode,
      slug: DEMO_SLUG,
      madrasaId: madrasaStr,
      students: `${studentCount} (with photo: ${studentsWithPhoto})`,
      staff_and_teachers: `${staffCount} (with photo: ${staffWithPhoto})`,
      parents: `${parentCount} (with father+mother photo: ${parentsWithPhoto})`,
      classes: classCount,
      sections: sectionCount,
      subjects: subjectCount,
      classRoutines: routineCount,
      examTerms: examNameCount,
      exams: examCount,
      examSchedules: scheduleCount,
      grades: gradeCount,
      results: resultCount,
      attendanceRecords: attendanceCount,
      studentFeeInvoices: studentFeeCount,
      transactions: txCount,
      boardingStudents: boardingCount,
      transportStudents: transportCount,
      hifzDailyEntries: hifzEntryCount,
      libraryBooks: bookCount,
    });
    console.log("=== SEED COMPLETED SUCCESSFULLY ===");
  } finally {
    await client.close();
  }
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("SEED ERROR:", err);
    process.exit(1);
  });
