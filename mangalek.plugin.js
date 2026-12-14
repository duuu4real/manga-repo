// Harbor manga source plugin: مانجا ليك / Mangalek (https://mangaleknet.com)
const BASE = "https://mangaleknet.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function formEncode(entries) {
  return entries
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
    .join("&");
}

async function getDoc(path) {
  const res = await harbor.http(BASE + path, {
    method: "GET",
    responseType: "text",
    headers: { "User-Agent": UA },
  });
  if (!res.ok) throw new Error("http " + res.status + " for " + path);
  return await harbor.parseHtml(res.body);
}

async function postDoc(path, body) {
  const res = await harbor.http(BASE + path, {
    method: "POST",
    responseType: "text",
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: body,
  });
  if (!res.ok) throw new Error("http " + res.status + " for " + path);
  return await harbor.parseHtml(res.body);
}

function abs(url) {
  if (!url) return undefined;
  url = url.trim();
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//")) return "https:" + url;
  if (url.startsWith("/")) return BASE + url;
  return BASE + "/" + url;
}

function imgFrom(img) {
  if (!img) return undefined;
  return abs(
    img.attr("data-src") ||
      img.attr("data-lazy-src") ||
      img.attr("data-lzl-src") ||
      img.attr("data-cfsrc") ||
      img.attr("data-manga-src") ||
      img.attr("src")
  );
}

function seriesIdFromHref(href) {
  const m = (href || "").match(/\/manga\/([^/?#]+)/);
  return m ? m[1] : null;
}

function chapterIdFromHref(href) {
  const m = (href || "").match(/\/manga\/([^/?#]+\/[^/?#]+)/);
  return m ? m[1] : null;
}

function normalizeStatus(raw) {
  if (!raw) return undefined;
  const s = raw.toLowerCase();
  if (s.includes("مكتمل") || s.includes("completed")) return "completed";
  if (s.includes("مستمر") || s.includes("ongoing") || s.includes("updating")) return "ongoing";
  if (s.includes("متوقف") || s.includes("hiatus") || s.includes("on hold")) return "hiatus";
  if (s.includes("ملغي") || s.includes("cancel")) return "cancelled";
  return raw.trim();
}

function cardToSummary(el) {
  const link =
    el.querySelector('.post-title a[href*="/manga/"]') ||
    el.querySelector('a[href*="/manga/"]');
  if (!link) return null;
  const id = seriesIdFromHref(link.attr("href"));
  if (!id) return null;
  const img = el.querySelector(".item-thumb img") || el.querySelector("img");
  const title = (link.attr("title") || link.text() || id).trim();
  if (!title) return null;
  return {
    id,
    title,
    cover: imgFrom(img),
  };
}

function parseChaptersFromDoc(doc) {
  return doc
    .querySelectorAll("li.wp-manga-chapter")
    .map((li) => {
      const a = li.querySelector("a");
      if (!a) return null;
      const href = (a.attr("href") || "").trim();
      if (!href || href.startsWith("#") || href.startsWith("javascript:")) return null;

      const chapId = chapterIdFromHref(href);
      if (!chapId) return null;

      const rawTitle = (a.text() || "").trim();
      const numMatch = rawTitle.match(/(\d+(?:\.\d+)?)/);
      const dateEl =
        li.querySelector(".chapter-release-date a") ||
        li.querySelector(".chapter-release-date .timediff") ||
        li.querySelector("span.chapter-release-date");
      const date =
        dateEl?.attr("title")?.trim() ||
        dateEl?.text()?.trim() ||
        undefined;

      return {
        id: chapId,
        chapter: numMatch ? numMatch[1] : null,
        title: rawTitle || undefined,
        volume: null,
        pages: 0,
        language: "ar",
        publishAt: date,
      };
    })
    .filter(Boolean);
}

async function loadMoreAjax(offset, options) {
  const page = Math.floor(offset / 48);
  const params = [
    ["action", "madara_load_more"],
    ["page", String(page)],
    ["template", "madara-core/content/content-archive"],
    ["vars[paged]", "1"],
    ["vars[template]", "archive"],
    ["vars[posts_per_page]", "48"],
    ["vars[post_type]", "wp-manga"],
    ["vars[post_status]", "publish"],
    ["vars[manga_archives_item_layout]", "big_thumbnail"],
  ];

  if (options.sortViews) {
    params.push(["vars[orderby]", "meta_value_num"]);
    params.push(["vars[meta_key]", "_wp_manga_views"]);
    params.push(["vars[order]", "DESC"]);
  }
  if (options.query) {
    params.push(["vars[s]", options.query]);
  }
  if (options.tagId) {
    params.push(["vars[tax_query][0][taxonomy]", "wp-manga-genre"]);
    params.push(["vars[tax_query][0][field]", "slug"]);
    params.push(["vars[tax_query][0][terms][0]", options.tagId]);
  }

  const doc = await postDoc("/wp-admin/admin-ajax.php", formEncode(params));
  return doc
    .querySelectorAll("div.page-item-detail, .manga__item, .c-tabs-item__content")
    .map(cardToSummary)
    .filter(Boolean);
}

const provider = {
  id: "mangalek",
  name: "مانجا ليك",

  async popular(offset, tagId) {
    return await loadMoreAjax(offset, { sortViews: true, tagId });
  },

  async search(query, offset, tagId) {
    return await loadMoreAjax(offset, { query: (query || "").trim(), tagId });
  },

  async detail(id) {
    const doc = await getDoc("/manga/" + id + "/");
    const h1 =
      doc.querySelector("div.post-title h1") ||
      doc.querySelector("div.post-title h3") ||
      doc.querySelector("#manga-title > h1");
    if (!h1) return null;

    const metaRow = (labels) => {
      let found;
      doc.querySelectorAll(".post-content_item").forEach((row) => {
        if (found) return;
        const heading = (row.querySelector(".summary-heading")?.text() || "").trim();
        const content = (row.querySelector(".summary-content")?.text() || "").trim();
        if (content && labels.some((l) => heading.includes(l))) {
          found = content;
        }
      });
      return found;
    };

    const descEl =
      doc.querySelector("div.description-summary div.summary__content") ||
      doc.querySelector("div.summary_content div.manga-excerpt") ||
      doc.querySelector("div.summary__content");

    const author =
      doc
        .querySelectorAll("div.author-content > a, div.manga-authors > a")
        .map((a) => (a.text() || "").trim())
        .filter(Boolean)
        .join(", ") || metaRow(["الكاتب", "المؤلف", "Author"]);

    return {
      id,
      title: (h1.text() || id).trim(),
      altTitle: metaRow(["أسماء أخرى", "Alternative", "Alt"]),
      cover: imgFrom(doc.querySelector("div.summary_image img")),
      description: descEl?.text()?.trim(),
      status: normalizeStatus(metaRow(["الحالة", "Status"])),
      author: author || undefined,
      lastChapter: doc.querySelector("li.wp-manga-chapter a")?.text()?.trim(),
    };
  },

  async chapters(id) {
    try {
      const doc = await postDoc("/manga/" + id + "/ajax/chapters/", "");
      const list = parseChaptersFromDoc(doc);
      if (list.length > 0) return list;
    } catch (e) {
      // Fallback to series page HTML
    }

    const page = await getDoc("/manga/" + id + "/");
    return parseChaptersFromDoc(page);
  },

  async pageUrls(chapterId) {
    let doc = await getDoc("/manga/" + chapterId + "/");
    if (doc.querySelector("#single-pager")) {
      doc = await getDoc("/manga/" + chapterId + "/?style=list");
    }
    const imgs = doc.querySelectorAll(
      "div.page-break img, li.blocks-gallery-item img, .reading-content img"
    );
    return imgs.map(imgFrom).filter(Boolean);
  },

  async tags() {
    try {
      const doc = await getDoc("/manga/");
      const seen = {};
      doc.querySelectorAll('a[href*="/manga-genre/"]').forEach((a) => {
        const href = a.attr("href") || "";
        const slug = href.split("/manga-genre/")[1]?.replace(/\/.*$/, "");
        const name = (a.text() || "").trim();
        if (slug && name && !/%/.test(slug) && !seen[slug]) {
          seen[slug] = name;
        }
      });
      return Object.keys(seen).map((slug) => ({
        id: slug,
        name: seen[slug],
        group: "التصنيف",
      }));
    } catch (e) {
      return [];
    }
  },
};

harbor.register(provider);
