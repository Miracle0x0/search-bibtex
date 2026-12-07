// USENIX uses presentation paths for newer proceedings and title slugs for migrated papers.
export function usenixPresentationUrl(value?: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = value.trim().match(/^https?:\/\/(?:www\.)?usenix\.org(\/conference\/[\w-]+\/([^\s?#]+?))\/?(?:[?#].*)?$/i);
  if (!match) return undefined;
  const path = match[2];
  const presentation = /^(?:[\w-]+\/)*presentation\/(?:[\p{L}\p{N}_-]|%[\da-f]{2})+$/iu.test(path);
  const migrated = /^\/conference\/[\w-]+\d{2}(?:-\d+)?\//i.test(match[1]) && /^(?:[\p{L}\p{N}_-]|%[\da-f]{2})+$/iu.test(path)
    && !/^(?:technical-sessions|(?:conference|workshop)-program|registration|call-for-papers)$/i.test(path);
  if ((!presentation && !migrated) || /%(?:2f|5c|2e)/i.test(path)) return undefined;
  return new URL(match[1], "https://www.usenix.org").href;
}

export function usenixArchivePaper(value?: string) {
  if (typeof value !== "string") return undefined;
  const match = value.trim().match(/^https?:\/\/(?:(?:www|static)\.)?usenix\.org\/(?:legacy\/)?((?:events?|(?:publications\/)?library\/proceedings)\/([a-z]+)(\d{2})\/([\w./-]+))\/?(?:[?#].*)?$/i);
  if (!match || match[1].split("/").includes("..") || !/\.(?:html?|pdf)$|_html\/$/i.test(match[4])) return undefined;
  return { url: `https://www.usenix.org/legacy/${match[1]}`, path: match[4], series: match[2].toLowerCase(), edition: match[3] };
}

// Recent proceedings use the event and presenter in their public PDF filename.
export function usenixDownload(value?: string) {
  if (typeof value !== "string") return undefined;
  const match = value.trim().match(/^https?:\/\/(?:www\.)?usenix\.org(\/(?:system|sites\/default)\/files\/((?:osdi|nsdi|fast|atc|usenixsecurity|soups|hotcloud|hotstorage)\d{2,4})(?:(?:spring|fall)?[_-]prepub)?[-_]([a-z0-9]+(?:-[a-z0-9]+)*)\.pdf)(?:[?#].*)?$/i);
  if (!match) return undefined;
  return {
    url: `https://www.usenix.org${match[1]}`,
    presentation: `https://www.usenix.org/conference/${match[2]}/presentation/${match[3]}`
  };
}

export function usenixPdfKey(url: string): string | undefined {
  const archive = usenixArchivePaper(url);
  if (archive && /\.pdf$/i.test(archive.path)) return `${archive.series}${archive.edition}/${archive.path}`;
  return usenixDownload(url)?.url;
}

export function usenixPaperUrl(value?: string): string | undefined {
  return usenixPresentationUrl(value) ?? usenixArchivePaper(value)?.url ?? usenixDownload(value)?.url;
}
