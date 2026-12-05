// What a site with candidate accounts (Workday, iCIMS, Oracle) needs from the person: input.applicant.
//   email        the address accounts are made with
//   password     the one password for ATS accounts this person makes (never typed elsewhere)
//   profile      the profile object (phone, street, city, region, ...)
//   resumeText   the resume as plain text, for boxes the ATS's own parse leaves blank; "" = none
//   accounts     { has(site, host), remember(site, host) }: tenants where an account exists
//   mail         { link({host, subject?, linkRe?, skip?, sinceMs?, waitMs?}) → url | null,
//                  code(company, sinceMs, {tenant?}) → code | null }: links and codes the ATS emails
// careers passes its Gmail reader and files; `autobrowse apply` passes applicantFiles().

/** The applicant on a run's input; a flow that needs an account stops without one. */
export function applicantOf(fp, input) {
  const a = input.applicant;
  if (!a?.email || !a.accounts || !a.mail)
    fp.human("this site needs an account: no applicant on the run input");
  return a;
}
