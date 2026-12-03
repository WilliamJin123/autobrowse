/** X (src/browser/flows/x-*.ts): what the flows read off x.com's DOM. */

const text = (el: Element | null | undefined): string =>
  (el as HTMLElement | null)?.innerText ?? "";

/** The rail's profile link href and the account menu's text (x-act `signedInAs`). */
export function rail(): { href: string | null; menu: string | null } {
  return {
    href:
      document
        .querySelector(
          "a[data-testid=AppTabBar_Profile_Link], nav[aria-label=Primary] a[aria-label=Profile]",
        )
        ?.getAttribute("href") ?? null,
    menu:
      document.querySelector(
        "[data-testid=SideNav_AccountSwitcher_Button], button[aria-label='Account menu']",
      )?.textContent ?? null,
  };
}

/** Each post on the page, as shown, before parsing (x-read `RawTweet`). */
export function tweets(): {
  user: string;
  text: string;
  time: string | null;
  href: string | null;
  social: string;
  metrics: string;
  photos: string[];
}[] {
  return [...document.querySelectorAll("article[data-testid=tweet]")].map((a) => {
    const time = a.querySelector("time[datetime]");
    return {
      user: text(a.querySelector("[data-testid=User-Name]")),
      text: text(a.querySelector("[data-testid=tweetText]")),
      time: time?.getAttribute("datetime") ?? null,
      href: time?.closest("a")?.getAttribute("href") ?? null,
      social: text(a.querySelector("[data-testid=socialContext]")),
      metrics: a.querySelector("[role=group]")?.getAttribute("aria-label") ?? "",
      photos: [...a.querySelectorAll<HTMLImageElement>("[data-testid=tweetPhoto] img")].map(
        (i) => i.src,
      ),
    };
  });
}

/** The page's JSON-LD blocks, raw. */
export function ldJson(): string[] {
  return [...document.querySelectorAll('script[type="application/ld+json"]')].map(
    (s) => s.textContent ?? "",
  );
}

/** The selected tab's name; "" when none. */
export function selectedTab(): string {
  return text(document.querySelector('[role=tab][aria-selected="true"]')).trim();
}

/** The main column's user cells: text and profile links. The sidebar's "Who to follow" is left out. */
export function userCells(): { text: string; hrefs: string[] }[] {
  return [...document.querySelectorAll("[data-testid=primaryColumn] [data-testid=UserCell]")].map(
    (c) => ({
      text: text(c),
      hrefs: [...c.querySelectorAll("a[href^='/']")].map((a) => a.getAttribute("href") ?? ""),
    }),
  );
}

/** The signed-in handle, off the side bar's profile link. */
export function ownHandle(): string | null {
  const h = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href");
  return h ? h.replace(/^\//, "") : null;
}

/** To the page's foot: X's list is virtual but sized for every loaded post, so the foot asks for more. */
export function toFoot(): void {
  scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
}

/** Trend cells' lines (rank and place, name, posts). */
export function trendCells(): string[][] {
  return [...document.querySelectorAll('[data-testid="trend"]')].map((c) =>
    [...c.querySelectorAll('div[dir="ltr"]')]
      .map((d) => (d.textContent ?? "").trim())
      .filter(Boolean),
  );
}
