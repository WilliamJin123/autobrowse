// A starter answer bank and profile for a new person (`autobrowse apply --init <dir>`).
// Patterns: the careers bank's tested ones (2026-10 to 12). Answers: SECRET:<profile field>
// or a decline, never a person's value. Order matters: the first rule that matches decides.

const DECLINE = "/prefer not|decline|do not wish|don.t wish|not to (say|answer|disclose)/";

/** @type {{pattern: string, answer: string, approved?: string, note?: string}[]} */
export const STARTER = [
  { pattern: "resume|\\bcv\\b|curriculum", answer: "FILE:resume", note: "--resume <pdf>" },
  { pattern: "transcript", answer: "FILE:transcript", note: "--file transcript=<pdf>" },
  { pattern: "cover letter", answer: "FILE:cover_letter", note: "--file cover_letter=<pdf>" },
  {
    pattern:
      "^(?!.*\\b(number|phone)\\b)(?!.*(privacy (policy|notice)|terms of (service|use)))(?=.{0,400}$).*(sms|whatsapp|text messag|mobile (alerts|messages|notifications))",
    answer: "No | /^no\\b|do not|don.t|decline|opt.?out|unsubscribe/",
    note: "text-message opt-ins",
  },
  {
    pattern:
      "^(?!.*referr).*(?:legal name|name as it appears|^(full |legal )?name$|full (legal )?name|first (&|and) last name)",
    answer: "SECRET:legal_name",
  },
  {
    pattern: "\\b(legal |preferred |given )?first name|given name|^preferred name|^pr[ée]nom",
    answer: "SECRET:first_name",
  },
  {
    pattern: "\\b(legal )?last name|surname|family name|^nom( de famille)?$",
    answer: "SECRET:last_name",
  },
  { pattern: "\\be-?mail\\b|courriel", answer: "SECRET:email" },
  { pattern: "country phone code|phone code", answer: "SECRET:phone_country" },
  {
    pattern:
      "^(your |contact |primary |best |preferred )*(phone|mobile|cell)(ular)?( phone)?( (number|no\\.?|#))?\\s*(\\([^)]*\\))?\\s*[:?*]?\\s*$|\\b(phone|mobile|cell(ular)?) (number|no\\.?|#)",
    answer: "SECRET:phone",
  },
  { pattern: "linkedin", answer: "SECRET:linkedin" },
  { pattern: "github", answer: "SECRET:github" },
  { pattern: "\\b(website|portfolio|personal site)\\b", answer: "SECRET:website" },
  {
    pattern:
      "^(?!.*(iran|cuba|north korea|syria|embargo|sponsor|otherwise|canad)).*(\\bu\\.?s\\.? (citizen|national|person|worker)|green card|lawful permanent resident|\\bu\\.?s\\.?\\b.{0,30}permanent resident)",
    answer: "SECRET:us_citizen_or_pr",
    note: "Yes or No; U.S. status only (Singapore PR is another question); the status guard never lets a Yes through unless profile.status lists us_citizen or us_permanent_resident",
  },
  { pattern: "without.{0,25}sponsor", answer: "SECRET:authorized_without_sponsorship" },
  { pattern: "^(?!.*without.{0,25}sponsor).*sponsor", answer: "SECRET:needs_sponsorship" },
  {
    pattern:
      "(authori[sz]ed|eligible|entitled) to work in the (city\\/)?(country|city)|work authorization|legally (permitted|allowed|authorized|eligible) to work",
    answer: "SECRET:authorized",
  },
  {
    pattern:
      "(are you|be) (at least )?(age )?18 (years )?(or (over|older)|of age)|at least 18|(16|18) or older",
    answer: "SECRET:over_18",
  },
  {
    pattern:
      "^(?!.*\\bhigh school\\b)(?!.*school district|.*educational agency)(?!if yes).*\\b(school|university|college|institution)\\b",
    answer: "SECRET:school",
  },
  {
    pattern:
      "(education|degree).{0,40}(in progress|pursuing|currently|enrolled)|(in progress|pursuing|currently enrolled).{0,40}(education|degree)",
    answer: "SECRET:degree",
  },
  { pattern: "\\bdegree\\b|pursuing|level of education", answer: "SECRET:degree" },
  { pattern: "\\b(major(?! life)|field of study|program|discipline)\\b", answer: "SECRET:major" },
  {
    pattern:
      "^(?!.*\\b(did|have) you graduated?\\b)(?=.*(graduat|expected completion|end date|complete your (university )?(studies|degree)))",
    answer: "SECRET:graduation",
    note: "a month and year: May 2027",
  },
  {
    pattern: "start date|available to start|earliest start|availability|date available",
    answer: "SECRET:start",
  },
  {
    pattern: "\\b(gpa|grade point|cumulative average)\\b",
    answer: "REQ:SECRET:gpa",
    note: "answers only a required GPA box",
  },
  {
    pattern:
      "relocat|(locations?|cities|offices?)\\b.{0,60}\\b(open to|interested in|willing to)|open to (living|working|relocating) in",
    answer: "PLACES | Yes",
    note: "PLACES ranks options by profile.places",
  },
  {
    pattern:
      "^(?!city$).*(?:\\b(city|current location|location)\\b|where are you (currently )?(located|based))",
    answer: "SECRET:location",
  },
  { pattern: "^city$", answer: "SECRET:city" },
  { pattern: "zip|postal code", answer: "SECRET:postal" },
  {
    pattern: "street|address line 1|^address( 1)?$|mailing address|home address|current address",
    answer: "SECRET:street",
  },
  { pattern: "\\bcountry\\b", answer: "SECRET:country" },
  {
    pattern:
      "how (did )?you (\\w+ )?(hear|heard|find|found|learn|learned|connect)|where did you (first )?(hear|find|learn)|\\bsource\\b|referral source",
    answer: "/linkedin/ | /job board|online|internet|website/ | Other",
  },
  {
    pattern: "(reasonable|disability|need any|require any|request an?).{0,25}accommodation",
    answer: "No | None",
  },
  { pattern: "\\bgender\\b", answer: DECLINE },
  { pattern: "transgender|lgbt|sexual orientation|sexuality", answer: DECLINE },
  {
    pattern: "race|ethnic|hispanic|latino|indigenous|aboriginal|visible minority",
    answer: DECLINE,
  },
  { pattern: "veteran|military", answer: `${DECLINE} | /^i am not a protected veteran/` },
  { pattern: "disabilit", answer: `${DECLINE} | /^no\\b/` },
  { pattern: "\\bpronouns?\\b", answer: "SECRET:pronouns" },
  {
    pattern: "preferred language|language of (communication|correspondence)|^language$",
    answer: "English",
  },
];

/** The profile `--init` writes: every SECRET: field above, plus the settings the flows read. */
export const PROFILE = {
  legal_name: "",
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  phone_country: "",
  linkedin: "",
  github: "",
  website: "",
  street: "",
  city: "",
  postal: "",
  country: "",
  location: "",
  school: "",
  degree: "",
  major: "",
  graduation: "",
  start: "",
  gpa: "",
  pronouns: "",
  authorized: "",
  needs_sponsorship: "",
  authorized_without_sponsorship: "",
  us_citizen_or_pr: "",
  over_18: "",
  region: "us",
  status: [],
  places: [],
};
