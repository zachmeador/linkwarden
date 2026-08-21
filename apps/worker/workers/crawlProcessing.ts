import { Browser } from "playwright";
import { CrawlJobStatus } from "@linkwarden/prisma/client";
import { prisma } from "@linkwarden/prisma";
import { delay } from "@linkwarden/lib/utils";
import archiveHandler from "../lib/archiveHandler";
import { launchBrowser } from "../lib/browser";
import discoverCrawlLinks from "../lib/discoverCrawlLinks";
import {
  claimNextCrawlPage,
  CRAWL_REQUEST_DELAY_MS,
  failOrRetryCrawlPage,
  markCrawlPageCanceled,
  markCrawlPageCompleted,
  releaseCrawlLeases,
} from "../lib/crawlQueue";

const BROWSER_MAX_AGE_MS = 30 * 60 * 1000;
const BROWSER_IDLE_TIMEOUT_MS = 60_000;
const IDLE_POLL_SECONDS = Math.max(0.25, CRAWL_REQUEST_DELAY_MS / 1_000);

const logInfo = (message: string) => console.log("\x1b[36m%s\x1b[0m", message);

export async function crawlProcessing(interval = 10) {
  logInfo("Starting recursive crawl processing...");

  let browser: Browser | null = null;
  let browserStartTs = 0;
  let lastActivityTs = 0;

  const closeBrowser = async () => {
    if (!browser) return;
    try {
      if (browser.isConnected()) await browser.close();
    } catch {}
    browser = null;
    browserStartTs = 0;
  };

  const ensureBrowser = async () => {
    if (
      browser?.isConnected() &&
      Date.now() - browserStartTs < BROWSER_MAX_AGE_MS
    ) {
      return browser;
    }

    await closeBrowser();
    browser = await launchBrowser();
    browserStartTs = Date.now();
    return browser;
  };

  while (true) {
    const crawlPage = await claimNextCrawlPage();

    if (!crawlPage) {
      if (
        browser &&
        lastActivityTs > 0 &&
        Date.now() - lastActivityTs >= BROWSER_IDLE_TIMEOUT_MS
      ) {
        await closeBrowser();
      }
      await delay(Math.min(interval, IDLE_POLL_SECONDS));
      continue;
    }

    const hostname = crawlPage.crawlJob.scopeHostname;

    try {
      if (!crawlPage.link) {
        throw new Error(
          "The Link associated with this crawl page was deleted."
        );
      }

      if (
        process.env.DISABLE_BROWSER === "true" ||
        process.env.DISABLE_PRESERVATION === "true"
      ) {
        throw new Error(
          "Recursive archiving requires browser preservation to be enabled."
        );
      }

      const activeBrowser = await ensureBrowser();
      lastActivityTs = Date.now();

      logInfo(
        `[crawl ${crawlPage.crawlJobId} page ${crawlPage.id}] depth=${crawlPage.depth} ${crawlPage.url}`
      );

      await archiveHandler(crawlPage.link, activeBrowser, {
        onPageLoaded: (page) => discoverCrawlLinks(page, crawlPage),
        failOnUnsafeUrl: true,
      });

      const [job, preservedLink] = await Promise.all([
        prisma.crawlJob.findUnique({
          where: { id: crawlPage.crawlJobId },
          select: { status: true },
        }),
        prisma.link.findUnique({
          where: { id: crawlPage.link.id },
          select: { id: true },
        }),
      ]);

      if (!preservedLink) {
        throw new Error(
          "The Link associated with this crawl page was deleted during processing."
        );
      }

      if (!job || job.status === CrawlJobStatus.CANCELED) {
        await markCrawlPageCanceled(crawlPage);
      } else {
        await markCrawlPageCompleted(crawlPage);
      }
    } catch (error) {
      console.error(
        `[crawl ${crawlPage.crawlJobId} page ${crawlPage.id}] failed`,
        error
      );

      const job = await prisma.crawlJob.findUnique({
        where: { id: crawlPage.crawlJobId },
        select: { status: true },
      });

      if (!job || job.status === CrawlJobStatus.CANCELED) {
        await markCrawlPageCanceled(crawlPage);
      } else {
        await failOrRetryCrawlPage(crawlPage, error);
      }
    } finally {
      await releaseCrawlLeases({
        crawlJobId: crawlPage.crawlJobId,
        hostname,
        leaseId: crawlPage.leaseId,
      });
    }
  }
}
