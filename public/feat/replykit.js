// Reply Helper, built-in mode: turns a lead's WhatsApp message into two human replies the rep can copy.
// Used when the AI is off (no key / no card) or fails, and as the instant first draft while the AI writes.
// Pure functions, no DOM: test/feat-reply-test.js runs them in Node.
// Facts come from feat/wa.js (CATALOG: fees, batch dates, links) and the brand (config/brand.json, served as /brand.js).
// Rules kept here, from the sales playbook: answer what they asked; one question at the end; links only when asked;
// fee only when asked, always with "EMI at checkout"; no job promise; no hidden codes; the public offer price
// only in the third option and only when they ask for a discount.

import { CATALOG, DEMO_URL, courseKey, regionOf, firstName, webinarFor } from "./wa.js";

const BRAND = globalThis.BRAND || { courses: [], links: {}, facts: {} };
const FACTS = BRAND.facts || {}, BC = BRAND.courses || [], NAME = BRAND.shortName || "us";
export const CLASS_VIDEO = (BRAND.links || {}).classVideo || "";
/** weeks per course, official exams, short names and projects: all from the brand's course list */
export const WEEKS = Object.fromEntries(BC.filter((c) => c.weeks).map((c) => [c.key, c.weeks]));
export const EXAMS = Object.fromEntries(BC.filter((c) => c.exams).map((c) => [c.key, c.exams]));
const SHORT = Object.fromEntries(BC.map((c) => [c.key, c.short]));
const PROJECTS = Object.fromEntries(BC.filter((c) => c.projects).map((c) => [c.key, c.projects]));
const PLACEMENT = BC.filter((c) => c.placement).map((c) => c.key); // placement support is written for these only
const NO_CODE = BC.filter((c) => c.coding === "none").map((c) => c.key);
const BEGIN = BC.find((c) => c.key === BRAND.beginnerCourse) || { key: "", short: "our beginner course", startsFrom: "" };
const MONTHS = FACTS.placementMonths || 6;
const LIST = BC.map((c) => c.short), orList = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(", ") + " or " + xs[xs.length - 1] : xs[0] || "");
/** the public website offer (brand "offer"): only for its courses, only until its end date */
export const OFFER = BRAND.offer ? { courses: BRAND.offer.courses || [], until: Date.parse(BRAND.offer.until), label: BRAND.offer.label || "offer price" } : { courses: [], until: 0, label: "" };
const untilLbl = OFFER.until ? new Date(OFFER.until).toLocaleDateString(BRAND.locale || "en-IN", { day: "numeric", month: "long" }) : "";

// ---------------------------------------------------------------- reading the message

const HINDI = /\b(kya|kyaa|hai|hain|h|kitna|kitni|kitne|kab|kaise|kaisa|mujhe|muje|mujhko|nahi|nahin|nhi|haan|han|karna|krna|karni|chahiye|chahta|chahti|hoga|hogi|batao|bataye|bata|bhai|aap|aapka|apka|mera|meri|raha|rahi|tha|thi|mein|abhi|kal|baad|paisa|paise|samajh|sakte|sakta|sakti|wala|wali|kuch|koi|accha|acha|theek|thik|ji)\b/gi;
export function langOf(msg) {
  const s = String(msg || "");
  if (/[ऀ-ॿ]/.test(s)) return "hi";
  return (s.match(HINDI) || []).length >= 2 ? "hi" : "en";
}

/** intents in the order they are handled; the first match decides the tone */
export const INTENTS = [
  ["stop", /\b(stop|unsubscribe|remove (me|my number)|don'?t (call|message|msg|text|disturb)|do not (call|message|disturb)|band karo|mat karo|mat bhejo)\b/i],
  ["paid", /\b(i have paid|i paid|paid (the )?(fee|fees|amount)|payment (is )?(done|successful|completed|complete)|transaction (is )?(done|successful)|have enrolled|pay kar diya|payment ho gaya|payment kar di)\b/i],
  ["payfail", /\b(payment (failed|fail|not going|declined|stuck|issue|problem|error)|not able to pay|unable to pay|can'?t pay online|(money|amount|paisa|paise) (got |was |is )?(deducted|cut|kat)|pay nahi ho)/i],
  ["notint", /\b(not interested|no interest|no thanks|nahi chahiye|interest nahi|interested nahi|don'?t want|already joined|joined (another|other|somewhere))\b/i],
  ["later", /\b(busy|call (me )?(later|tomorrow|after|in the evening|tonight|at \d)|in a meeting|driving|baad me|baad mein|kal (call|baat)|abhi busy|not now|later)\b/i],
  ["pick1", /^\s*(1|one|option 1)\s*[.)!]?\s*$/i],
  ["pick2", /^\s*(2|two|option 2)\s*[.)!]?\s*$/i],
  ["pick3", /^\s*(3|three|option 3)\s*[.)!]?\s*$/i],
  ["refund", /\b(refund|money back|cancel(lation)?)\b/i],
  ["discount", /\b(discount|coupon|offer|cheaper|reduce|kam (ho|kar|karo)|best price|scholarship|concession|less price)\b/i],
  ["emi", /\b(emi|instal+ments?|monthly|loan|part payment|in parts|kist)\b/i],
  ["fee", /\b(fee|fees|price|cost|charges?|how much|kitna|kitni|kitne|amount|pricing|paisa|paise)\b/i],
  ["placement", /\b(placements?|job|jobs|naukri|hire|hiring|salary|package|lpa|ctc|interviews?|guarantee)\b/i],
  ["batch", /\b(batch|start(s|ing)?|when (is|does|will|can)|kab (se|start|shuru|hai)|joining date|next class|date)\b/i],
  ["timing", /\b(timings?|schedule|weekends?|weekdays?|class (time|days)|what time|full[- ]time|office hours|working hours|night|evening classes?)\b/i],
  ["abroad", /\b(usd|dollars?|usa|u\.s\.|canada|dubai|uae|abroad|outside india|time ?zone|est|pst|gmt|uk time|singapore)\b/i],
  ["coding", /\b(non[- ]?tech|no coding|coding|programming|beginner|fresher|background|python|can i (do|join|learn)|eligible|eligibility)\b/i],
  ["cert", /\b(certificat\w*|certified|exam)\b/i],
  ["recordings", /\b(recordings?|recorded|miss(ed)? (a |the )?class|lifetime|access)\b/i],
  ["demo", /\b(demo|trial|sample class|free class|counsel+ing|counsel+or|talk to (someone|a trainer|the trainer|mentor))\b/i],
  ["webinar", /\b(webinar|masterclass|zoom|session link|live session)\b/i],
  ["trainer", /\b(trainers?|faculty|teachers?|mentors?|who (will )?teach)\b/i],
  ["trust", /\b(fake|scam|fraud|genuine|legit|trust|reviews?|who are you|which company|kaun|kon ho)\b/i],
  ["syllabus", /\b(syllabus|curriculum|brochure|pdf|modules?|topics|what (will|do) (i|we) learn)\b/i],
  ["details", /\b(details?|info|information|tell me more|more about|share (it|the)|send (it|me))\b/i],
  ["interested", /\b(interested|want to join|i want|enrol+|join|seat|register|admission)\b/i],
  ["greet", /^\s*(hi+|hello|hey|hlo|good (morning|afternoon|evening)|namaste|namaskar)\b/i],
  ["thanks", /^\s*(ok(ay)?|k|sure|fine|great|noted|done|thanks|thank you|thx|ty|👍|🙏)[\s.!🙏👍]*$/iu],
];
const QUESTIONS = ["refund", "discount", "emi", "fee", "placement", "batch", "timing", "abroad", "coding", "cert", "recordings", "demo", "webinar", "trainer", "trust", "syllabus", "details"];

export function intentsOf(msg) {
  const s = String(msg || "").replace(/https?:\/\/\S+/g, " ");
  const found = INTENTS.filter(([, re]) => re.test(s)).map(([k]) => k);
  // "not now" is a later, not a no; a stop beats everything
  if (found.includes("stop")) return ["stop"];
  if (found.includes("notint") && /not now|abhi nahi/i.test(s)) return ["later"];
  if (found.includes("fee") && found.includes("emi")) found.splice(found.indexOf("fee"), 1);
  if (found.includes("details") && found.includes("syllabus")) found.splice(found.indexOf("details"), 1);
  return found;
}

// ---------------------------------------------------------------- the lines

function facts(lead, now, rep) {
  const key = courseKey(lead && lead.tab, lead && lead.courseName), c = CATALOG[key] || null, R = regionOf(lead || {});
  return { key, c, R, n: firstName(lead && lead.name), short: SHORT[key] || "the course", weeks: WEEKS[key], now, rep: rep || "your advisor",
    std: !!(c && c.std) };
}

/** each line: [core sentence, extra sentence?] in English and Hinglish */
function lines(k, f) {
  const { c, R, short, weeks, key, std } = f;
  const fee = c && c.fee ? (R !== "IN" && c.fee[R] ? c.fee[R] : c.fee.IN) : "";
  const local = R !== "IN" && c && c.fee && c.fee[R];
  const what = (weeks ? weeks + " weeks of live classes" : "live classes") + (PROJECTS[key] ? ", " + PROJECTS[key] : "") + " and lifetime access to every recording";
  const whatH = (weeks ? weeks + " weeks ki live classes" : "live classes") + (PROJECTS[key] ? ", " + PROJECTS[key] : "") + " aur har recording ka lifetime access";
  const when = std && FACTS.classesStd ? FACTS.classesStd : "on weekends";
  const whenH = std && FACTS.classesStdHi ? FACTS.classesStdHi : "weekends pe";
  const L = {
    fee: !c ? [[`The fee depends on the course. Which one are you looking at: ${LIST.slice(0, 2).join(", ")}, or another?`], [`Fee course pe depend karti hai. Aap kaunsa course dekh rahe ho: ${LIST.slice(0, 2).join(", ")} ya koi aur?`]]
      : R !== "IN" && !local ? [[`The website shows the ${short} price in your currency at checkout; let me confirm the exact amount for you today.`, `It covers ${what}.`], [`${short} ka price checkout pe aapki currency mein dikhta hai; exact amount main aaj confirm karke batati hoon.`, `Isme ${whatH} milta hai.`]]
      : R !== "IN" ? [[`For you the ${short} fee is ${fee}, paid by international card at checkout.`, `It covers ${what}.`], [`Aapke liye ${short} ki fee ${fee} hai, checkout pe international card se pay hota hai.`, `Isme ${whatH} milta hai.`]]
      : [[`The ${short} fee is ${fee}, and EMI options are shown at checkout if monthly is easier.`, `It covers ${what}.`], [`${short} ki fee ${fee} hai, aur checkout pe EMI ka option bhi hai agar monthly easy rahe.`, `Isme ${whatH} milta hai.`]],
    emi: R !== "IN" ? [["EMI works only on Indian cards, so for dollar or euro payments it isn't available, sorry.", "You can still pay in Indian rupees with an Indian card if that helps."], ["EMI sirf Indian cards pe hota hai, dollar ya euro payment pe nahi.", "Agar Indian card hai toh rupees mein pay karke EMI le sakte ho."]]
      : [[`Yes, EMI is available${fee ? ` on the ${fee} fee` : ""}. ${FACTS.emiHint || "At checkout choose EMI and you'll see the plans your bank offers."}`, "Whether it's no-cost depends on your bank."], [`Haan, EMI available hai${fee ? ` (${fee} fee pe)` : ""}. ${FACTS.emiHintHi || "Checkout pe EMI choose karo, aapke bank ke plans dikh jayenge."}`, "No-cost EMI aapke bank pe depend karta hai."]],
    discount: [[`The fee is the same for everyone, so there's no special code I can share.${R === "IN" ? " What most people do is pay through EMI at checkout, so it's a small monthly amount." : ""}`, `For that you get ${what}.`], [`Fee sabke liye same hai, toh koi special code nahi hai.${R === "IN" ? " Zyada log checkout pe EMI le lete hain, toh monthly chhota amount ban jata hai." : ""}`, `Isme ${whatH} milta hai.`]],
    batch: !c ? [[`Our next batches start in ${FACTS.nextBatches || "the coming months"}. Which course are you looking at?`], [`Hamare next batches ${FACTS.nextBatches || "jaldi"} mein start ho rahe hain. Aap kaunsa course dekh rahe ho?`]]
      : [[`The next ${short} batch starts ${c.batch}.`, std ? `Classes are live on ${when}, and every class is recorded.` : "Classes are live on weekends, and every class is recorded."], [`${short} ka next batch ${c.batch} se start ho raha hai.`, `Classes live hoti hain ${whenH}, aur har class record hoti hai.`]],
    timing: [[`Classes are live on ${when}, so they fit around a full-time job.`, "Every class is recorded and on your dashboard within 24 hours, so a missed class is never lost."], [`Classes live hoti hain ${whenH}, toh job ke saath easily ho jata hai.`, "Har class record hoti hai aur 24 ghante mein dashboard pe aa jati hai, toh miss ho jaye toh bhi tension nahi."]],
    abroad: [[FACTS.abroadTimes || "Classes are live on weekends.", "And every class is recorded, so you can also watch at your own time."], [FACTS.abroadTimesHi || "Classes weekends pe live hoti hain.", "Har class record bhi hoti hai, toh apne time pe bhi dekh sakte ho."]],
    syllabus: !c ? [["Sure! Which course should I send the syllabus for?"], ["Zaroor! Kis course ka syllabus bhejun?"]]
      : [[`Here's the ${short} syllabus: ${c.syllabus}`, c.capstone ? `And the projects you'll build: ${c.capstone}` : ""], [`Ye raha ${short} ka syllabus: ${c.syllabus}`, c.capstone ? `Aur jo projects banaoge: ${c.capstone}` : ""]],
    details: !c ? [[`Happy to help! Which course are you interested in: ${orList(LIST)}?`], [`Zaroor! Aapko kis course mein interest hai: ${orList(LIST).replace(/ or ([^,]*)$/, " ya $1")}?`]]
      : [[`${short} is a ${weeks ? weeks + "-week " : ""}live online course, ${std ? "classes on " + when : "classes on weekends"}, and the next batch starts ${c.batch}.`, `Here's the full syllabus: ${c.syllabus}`], [`${short} ek ${weeks ? weeks + " weeks ka " : ""}live online course hai, ${std ? "classes " + whenH : "classes weekends pe"}, aur next batch ${c.batch} se hai.`, `Poora syllabus yahan hai: ${c.syllabus}`]],
    placement: PLACEMENT.includes(key)
      ? [[`I'll be honest with you: no institute can guarantee a job, and we don't. What you do get is ${MONTHS} months of placement support after the course: mock interviews, resume and LinkedIn help, and job openings shared in the alumni group.`, "The interviews are yours to crack, and we prepare you hard for them."], [`Main honestly bataungi: koi bhi institute job guarantee nahi kar sakta, aur hum bhi nahi karte. Course ke baad ${MONTHS} mahine ka placement support milta hai: mock interviews, resume aur LinkedIn help, aur alumni group mein job openings.`, "Interview aapko crack karna hai, aur uski poori taiyaari hum karwate hain."]]
      : [["To be honest, no institute can guarantee a job, and we don't. Let me confirm exactly what career support comes with this course and tell you today."], ["Honestly, koi bhi institute job guarantee nahi kar sakta, hum bhi nahi. Is course ke saath kya career support milta hai, main confirm karke aaj batati hoon."]],
    coding: NO_CODE.includes(key) ? [[`No coding experience is needed for ${short}${key === BEGIN.key && BEGIN.startsFrom ? "; it starts from " + BEGIN.startsFrom : ""}.`, "It does take steady effort every week, and the trainers help you through it."], [`${short} ke liye coding aani zaroori nahi hai${key === BEGIN.key && BEGIN.startsFrom ? ", " + BEGIN.startsFrom + " se start hota hai" : ""}.`, "Haan, har week thodi mehnat lagti hai, aur trainers poora help karte hain."]]
      : c && BEGIN.key && key !== BEGIN.key ? [[`For ${short} some coding background helps. If you've never coded, ${BEGIN.short} is the better start${BEGIN.startsFrom ? "; it begins from " + BEGIN.startsFrom : ""}.`, "Tell me a little about your background and I'll tell you honestly which fits."], [`${short} ke liye thoda coding background helpful hai. Agar kabhi coding nahi ki, toh ${BEGIN.short} better start hai.`, "Apna background thoda batao, main honestly bataungi kaunsa fit hai."]]
      : [["It depends a bit on your background. Tell me what you studied or work on, and I'll tell you honestly if it fits."], ["Ye aapke background pe depend karta hai. Aap kya padhe ho ya kya kaam karte ho, batao, main honestly bataungi fit hai ya nahi."]],
    cert: [[`When you finish the course and projects you get the ${NAME} completion certificate for LinkedIn.${EXAMS[key] ? ` The official ${EXAMS[key]} certificates come when you pass their exams; the course prepares you for them (exam fees are separate).` : ""}`], [`Course aur projects complete karne pe ${NAME} ka completion certificate milta hai, LinkedIn ke liye.${EXAMS[key] ? ` ${EXAMS[key]} ke official certificates unka exam pass karne pe milte hain; course uski taiyaari karwata hai (exam fee alag hai).` : ""}`]],
    recordings: [["Every class is recorded and on your dashboard within 24 hours, and you keep lifetime access to all of it.", "If you miss a class, you watch it and bring your doubts to the next live session."], ["Har class record hoti hai aur 24 ghante mein dashboard pe aa jati hai, lifetime access ke saath.", "Class miss ho jaye toh recording dekh lo aur doubts next live class mein pooch lo."]],
    refund: [["Enrolments are final, there's no refund, because you get lifetime access to everything from day one. If plans change, you can move to a later batch once for free, up to 5 days before it starts.", "That's why I'd suggest a free 1:1 call first, so you're sure before you pay."], ["Enrolment final hota hai, refund nahi hota, kyunki pehle din se hi sab ka lifetime access mil jata hai. Plans change ho toh ek baar free mein next batch mein shift kar sakte ho, start se 5 din pehle tak.", "Isliye main suggest karungi pehle ek free 1:1 call kar lo, taaki pay karne se pehle poora clear ho."]],
    demo: [[`There's no free trial class, but you can book a free 1:1 call where we walk you through the whole course, no obligation: ${DEMO_URL}`, `You can also watch a real class from a recent batch: ${CLASS_VIDEO}`], [`Free trial class nahi hoti, par aap free 1:1 call book kar sakte ho, poore course ka walkthrough, koi obligation nahi: ${DEMO_URL}`, `Hamari ek recent batch ki real class bhi dekh sakte ho: ${CLASS_VIDEO}`]],
    webinar: (() => { const w = webinarFor(key, f.now); return w ? [[`Yes! "${w.title}" is on ${w.when}, free and online${w.speaker ? " with " + w.speaker : ""}. Register here: ${w.url}`, "Everyone who registers gets the recording too."], [`Haan! "${w.title}" ${w.when} ko hai, online free${w.speaker ? ", " + w.speaker + " ke saath" : ""}. Yahan register karo: ${w.url}`, "Register karne walon ko recording bhi milti hai."]]
      : [[`There's no free webinar announced right now, but you can book a free 1:1 call with us instead: ${DEMO_URL}`], [`Abhi koi free webinar announce nahi hua hai, par aap free 1:1 call book kar sakte ho: ${DEMO_URL}`]]; })(),
    trainer: [[FACTS.trainerLine || "Classes are taught live by working engineers and certified trainers.", `You can see a real class here: ${CLASS_VIDEO}`], [FACTS.trainerLineHi || "Classes live padhate hain working engineers aur certified trainers.", `Ek real class yahan dekh sakte ho: ${CLASS_VIDEO}`]],
    trust: [[FACTS.trustLine || `${NAME} teaches live online.`, `You can see a real class here: ${CLASS_VIDEO}, and payments go only through the secure checkout on our official website.`], ["Bilkul sahi sawaal! " + (FACTS.trustLineHi || `${NAME} live online padhata hai.`), `Ek real class yahan dekh lo: ${CLASS_VIDEO}, aur payment sirf hamari official website ke secure checkout se hota hai.`]],
  };
  return L[k] || null;
}

const ACK = { en: { fee: "Sure", emi: "Sure", discount: "Totally fair to ask", batch: "Sure", timing: "Good question", abroad: "Sure", syllabus: "Sure", details: "Sure", placement: "Good question",
  coding: "Good question", cert: "Good question", recordings: "Good question", refund: "Fair question", demo: "Sure", webinar: "Sure", trainer: "Good question", trust: "Fair question" },
  hi: { fee: "Zaroor", emi: "Zaroor", discount: "Bilkul sahi poocha", batch: "Zaroor", timing: "Accha sawaal", abroad: "Zaroor", syllabus: "Zaroor", details: "Zaroor", placement: "Accha sawaal",
  coding: "Accha sawaal", cert: "Accha sawaal", recordings: "Accha sawaal", refund: "Sahi sawaal", demo: "Zaroor", webinar: "Zaroor", trainer: "Accha sawaal", trust: "Sahi sawaal" } };

const CLOSE = { en: { fee: "Shall I send you the seat link?", emi: "Shall I send you the seat link so you can see the EMI plans?", discount: "Would a quick 10-minute call help you decide?",
  batch: "Do weekends work for you?", timing: "Would that work with your schedule?", abroad: "Would that time work for you?", syllabus: "Which part would you like me to explain?",
  details: "Are you working right now, or still studying?", placement: "What role are you aiming for?", coding: "What's your background right now?", cert: "Are you aiming for a particular certification?",
  recordings: "Would that work with your schedule?", refund: "Would you like to book that call?", demo: "Which time suits you for the call?", webinar: "Will you be able to join live?",
  trainer: "Would you like a short call with the trainer?", trust: "Would a quick call with us help?" },
  hi: { fee: "Seat link bhej doon?", emi: "Seat link bhej doon taaki EMI plans dekh sako?", discount: "Ek chhoti si 10 minute call karein, decide karne mein help hogi?",
  batch: "Weekends aapke liye theek rahenge?", timing: "Aapke schedule ke saath chalega?", abroad: "Ye time aapke liye theek rahega?", syllabus: "Kaunsa part explain karun?",
  details: "Aap abhi job kar rahe ho ya padhai?", placement: "Aap kis role ke liye aim kar rahe ho?", coding: "Aapka background abhi kya hai?", cert: "Koi particular certification ka plan hai?",
  recordings: "Aapke schedule ke saath chalega?", refund: "Call book karein?", demo: "Call ke liye kaunsa time theek rahega?", webinar: "Live join kar paoge?",
  trainer: "Trainer ke saath ek chhoti call karwa doon?", trust: "Ek chhoti call karein?" } };

const TIP = {
  fee: "They asked the fee: a warm lead. Call within the hour if you can; next step: Send fee and payment link.",
  emi: "EMI question = they are working out how to pay. Call today and walk them through checkout.",
  discount: "Send option 1 first (EMI and value). Use the last option, the public offer price, only if price is still the blocker. Never a code.",
  batch: "Asked the start date: likely planning to join. Offer a call to lock the seat.",
  timing: "Timing worry: stress weekends + recordings. Log their worry as \"timing\".",
  abroad: "Lead abroad: quote their local price only if the list has it; no EMI on dollar payments.",
  syllabus: "Log: Sent syllabus PDF on WhatsApp. Follow up in 1 day: \"Did you get a chance to look?\"",
  details: "They want details: find out if they are working or studying, then call.",
  placement: "Placement question: never promise a job, salary or company names. Log their goal.",
  coding: `Fit question: be honest. Beginners go to ${BEGIN.short}.`,
  cert: "Never say \"you will get certified\". Exam fees are separate.",
  recordings: "Recordings answer the \"I work full time\" worry; use it on the call too.",
  refund: "Say \"no refund\" clearly before payment. Push the free 1:1 call.",
  demo: "Hottest kind of lead: call within 1 hour.",
  webinar: "Log: Invite to the webinar. Call after the webinar.",
  trainer: "If they want, offer a short call with the trainer (check with the manager first).",
  trust: "Trust question: send proof, never pressure. A call usually settles it.",
  later: "Set a call-back time on the lead so it shows up when due.",
  notint: "Log \"Not interested\" with their reason (Will not buy). If it is \"not now\", set a follow-up date instead.",
  stop: "They said STOP: set the stage to Will not buy, write \"said STOP\", and do not call or message again.",
  paid: "Check the lead shows as Bought (paid leads are marked every 15 minutes). If not, tell the manager.",
  payfail: "Payment problem: if money was deducted, note the time and amount and tell the manager today. Never ask for card numbers, OTPs or UPI PINs.",
  pick1: "Working professional: the best payers. Call today; ask role, years, goal, budget.",
  pick2: "Student: parents may decide. Ask their year and who pays.",
  pick3: "Job seeker / switcher: ask current role and target role. No job promises.",
  interested: "Ready to join: call now, or send the fee and seat link if they prefer chat.",
  greet: "They said hi: ask one easy question, no links or price yet.",
  thanks: "Keep it going: ask for a short call time.",
  unknown: "Not sure what they mean: ask the assistant, or check with the manager before answering.",
};

// ---------------------------------------------------------------- composing

function fixed(k, f, lang) {
  const n = f.n !== "there" ? f.n : "";
  const hi = lang === "hi", short = f.short;
  const T = {
    stop: hi ? ["Sorry for the trouble. Aapko ab hamari taraf se koi message ya call nahi aayega. All the best!", "Theek hai, ab aapko koi message nahi aayega. Take care!"]
      : ["Sorry for the trouble. I've made a note, and you won't get any more calls or messages from us. All the best!", "Understood, no more messages from us. Take care!"],
    notint: hi ? [`Koi baat nahi${n ? " " + n : ""}, batane ke liye thanks. Kabhi bhi hamare courses dekhna ho toh bas yahan message kar dena. All the best!`, "No problem, thanks for letting me know. All the best!"]
      : [`No problem${n ? " " + n : ""}, thanks for letting me know. If you ever want to look at our courses again, just message me here. All the best!`, "No problem at all, thanks for telling me. All the best!"],
    later: hi ? [`Koi baat nahi${n ? " " + n : ""}! Aaj ya kal kaunsa time theek rahega? Main tabhi call karungi.`, "Bilkul, aap batao kab call karun?"]
      : [`No problem${n ? " " + n : ""}! What time works better for you, today or tomorrow? I'll call you then.`, "Sure, just tell me a good time and I'll call you then."],
    paid: hi ? [`Wow, congratulations${n ? " " + n : ""} aur ${NAME} mein welcome! 🎉 Confirmation aur onboarding emails thodi der mein aa jayengi. Kuch na aaye toh mujhe yahan message kar dena.`, "Congratulations aur welcome! 🎉 Onboarding emails jaldi aa jayengi."]
      : [`Congratulations${n ? " " + n : ""}, and welcome to ${NAME}! 🎉 Your confirmation and onboarding emails will reach you shortly. If anything doesn't arrive in a few hours, message me here.`, "Congratulations and welcome aboard! 🎉 Your onboarding emails are on the way."],
    payfail: hi ? ["Sorry, ye pareshani hui. Kya aap mujhe us screen ka screenshot aur payment ka time bhej sakte ho? Main turant check karwati hoon. Dobara try karna ho toh UPI sabse smooth chalta hai.", "Sorry! Screen ka screenshot aur payment ka time bhej do, main abhi check karwati hoon."]
      : ["Sorry about that! Could you send me a screenshot of that screen and the time you paid? I'll get it checked right away. If you try again, UPI usually goes through most smoothly.", "Sorry about that! Please send me a screenshot and the payment time, and I'll get it checked right away."],
    pick1: hi ? [`Great! Working professionals ke liye ${short} achha fit hai: classes sirf weekend evenings mein, aur projects jo aap kaam pe dikha sako. Abhi aap kis role mein ho, aur kitne saal ka experience hai?`, "Great! Abhi aap kis role mein ho aur kitne saal ka experience hai?"]
      : [`Great! ${short} works well alongside a job: classes are only on weekend evenings, and you build projects you can show at work. What role are you in right now, and how many years of experience do you have?`, "Great! What role are you in right now, and how many years of experience?"],
    pick2: hi ? [`Nice! ${BEGIN.short} students ke liye best start hai${BEGIN.startsFrom ? ", " + BEGIN.startsFrom + " se shuru hota hai" : ""}, coding pehle se aani zaroori nahi. Aap kaunse year mein ho, aur kya padh rahe ho?`, "Nice! Aap kaunse year mein ho aur kya padh rahe ho?"]
      : [`Nice! For students, ${BEGIN.short} is the best start${BEGIN.startsFrom ? ": it begins from " + BEGIN.startsFrom : ""}, so you don't need to know coding already. Which year are you in, and what are you studying?`, "Nice! Which year are you in, and what are you studying?"],
    pick3: hi ? [`Samajh gayi. Course ke baad ${MONTHS} mahine ka placement support milta hai: mock interviews, resume help aur alumni group mein job openings (job guarantee nahi, par poori taiyaari). Abhi aap kya kar rahe ho, aur kis role mein jana chahte ho?`, "Samajh gayi. Abhi aap kya kar rahe ho aur kis role mein jana hai?"]
      : [`Got it. After the course you get ${MONTHS} months of placement support: mock interviews, resume help and job openings shared in the alumni group (not a job guarantee, but real preparation). What are you doing right now, and which role do you want to move into?`, "Got it. What are you doing now, and which role do you want to move into?"],
    interested: f.c ? (hi ? [`Ye sunke achha laga${n ? " " + n : ""}! ${short} ka next batch ${f.c.batch} se hai. Fee aur seat link bhejun, ya pehle 10 minute ki call kar lein?`, "Great! Seat link bhejun ya pehle ek chhoti call kar lein?"]
      : [`That's great to hear${n ? ", " + n : ""}! The next ${short} batch starts ${f.c.batch}. Shall I send you the fee and seat link, or would you like a quick 10-minute call first?`, "Great! Shall I send the seat link, or a quick call first?"])
      : (hi ? ["Ye sunke achha laga! Aap kaunsa course join karna chahte ho?", "Great! Kaunsa course?"] : ["That's great to hear! Which course would you like to join?", "Great! Which course are you thinking of?"]),
    greet: hi ? [`Hi${n ? " " + n : ""}! Main ${f.rep}, ${NAME} se 😊 ${f.c ? `Aapne ${short} ke baare mein enquiry ki thi. ` : ""}Aap abhi job kar rahe ho ya padhai?`, `Hi${n ? " " + n : ""}! Batao, main kaise help karun?`]
      : [`Hi${n ? " " + n : ""}! ${f.rep} here from ${NAME} 😊 ${f.c ? `You'd enquired about ${short}. ` : ""}Are you working right now, or still studying?`, `Hi${n ? " " + n : ""}! How can I help you today?`],
    thanks: hi ? ["Welcome! Baaki sawaalon ke liye 10 minute ki call kab karein?", "Koi baat nahi! Aur kuch poochna ho toh batana."] : ["Anytime! When would be a good time for a quick 10-minute call to answer the rest?", "Anytime! Message me if anything else comes up."],
    unknown: hi ? [`Message ke liye thanks${n ? " " + n : ""}! Main isko theek se check karke aaj hi batati hoon.`, "Thanks! Check karke abhi batati hoon."]
      : [`Thanks for your message${n ? ", " + n : ""}! Let me check this properly and get back to you today.`, "Thanks! Let me check and get back to you shortly."],
  };
  return T[k];
}

/**
 * compose(msg, lead, o) -> { replies: [{label, text}], tip, intents, lang, course }
 *   lead: { name, tab, courseName?, country?, phone? }   o: { now?, lang? ("en" | "hi" to force) }
 */
export function compose(msg, lead = {}, o = {}) {
  const now = o.now || Date.now(), text = String(msg || "").trim();
  const lang = o.lang === "en" || o.lang === "hi" ? o.lang : langOf(text);
  const f = facts(lead, now, o.rep), found = intentsOf(text);
  const qs = found.filter((k) => QUESTIONS.includes(k)).slice(0, 2);
  const lead1 = ["stop", "paid", "payfail", "notint", "later", "pick1", "pick2", "pick3"].find((k) => found.includes(k));
  let replies, primary;

  if (lead1) {
    primary = lead1;
    const [a, b] = fixed(lead1, f, lang);
    replies = [{ label: "Reply", text: a }, { label: "Shorter", text: b }];
  } else if (qs.length) {
    primary = qs[0];
    const ls = qs.map((k) => lines(k, f)).filter(Boolean).map((x) => x[lang === "hi" ? 1 : 0]);
    if (qs[0] === "batch" && qs[1] === "timing") ls[0] = [ls[0][0]];
    const ack = ACK[lang][primary] + (f.n !== "there" ? (lang === "hi" ? " " + f.n : ", " + f.n) : "") + "!";
    const close = CLOSE[lang][primary];
    const full = [ack + " " + ls[0].filter(Boolean).join(" "), ...ls.slice(1).map((x) => x.filter(Boolean).join(" ")), close].join("\n\n");
    const short = [ack + " " + ls.map((x) => x[0]).join(" "), close].join("\n\n");
    replies = [{ label: "Reply", text: full }];
    if (short !== full) replies.push({ label: "Shorter", text: short });
    if (primary === "discount" && OFFER.courses.includes(f.key) && now <= OFFER.until && f.R === "IN") {
      replies.push({ label: "With the " + OFFER.label, text: lang === "hi"
        ? `${ack}\n\nAbhi website pe ${f.short} pe ${OFFER.label} chal raha hai, ${untilLbl} tak, aur checkout pe apne aap lag jata hai. Upar se EMI bhi le sakte ho.\n\n${CLOSE.hi.fee}`
        : `${ack}\n\nRight now the website has a ${OFFER.label} on ${f.short}, until ${untilLbl}, and it's applied automatically at checkout. You can still pay through EMI on top of that.\n\n${CLOSE.en.fee}` });
    }
  } else {
    primary = ["interested", "greet", "thanks"].find((k) => found.includes(k)) || "unknown";
    const [a, b] = fixed(primary, f, lang);
    replies = [{ label: "Reply", text: a }, { label: "Shorter", text: b }];
  }
  const tip = (!f.c && qs.length ? "This lead has no course on file: the reply asks which course. " : "") + TIP[primary];
  return { replies: replies.filter((r) => r.text), tip, intents: found.length ? found : ["unknown"], lang, course: f.key || "", primary };
}

/** "replied on WhatsApp (asked about fee, EMI)" for the CRM remark */
const WORD = { fee: "fee", emi: "EMI", discount: "discount", batch: "batch date", timing: "timings", abroad: "time zone/price abroad", syllabus: "syllabus", details: "details",
  placement: "placement", coding: "eligibility", cert: "certificate", recordings: "recordings", refund: "refund", demo: "1:1 call/demo", webinar: "webinar", trainer: "trainers",
  trust: "whether we are genuine", later: "call later", notint: "not interested", stop: "STOP", paid: "says paid", payfail: "payment problem", pick1: "working professional",
  pick2: "student", pick3: "job seeker/switching", interested: "wants to join", greet: "said hi", thanks: "said ok/thanks" };
export function replyNote(intents) {
  let ks = (intents || []).filter((k) => WORD[k]);
  if (ks.some((k) => !["greet", "thanks"].includes(k))) ks = ks.filter((k) => !["greet", "thanks"].includes(k)); // "said hi" only when that is all they said
  if (ks.includes("emi") && !ks.includes("fee")) ks.unshift("fee"); // the EMI reply always quotes the fee
  const w = ks.map((k) => WORD[k]);
  return "Replied on WhatsApp" + (w.length ? " (" + w.slice(0, 3).join(", ") + ")" : "");
}
