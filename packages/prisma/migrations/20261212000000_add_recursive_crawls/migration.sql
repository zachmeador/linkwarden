-- CreateEnum
CREATE TYPE "CrawlJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "CrawlPageStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELED');

-- CreateTable
CREATE TABLE "CrawlJob" (
    "id" SERIAL NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "seedLinkId" INTEGER,
    "collectionId" INTEGER NOT NULL,
    "requestedUrl" TEXT NOT NULL,
    "effectiveUrl" TEXT,
    "scopeHostname" TEXT NOT NULL,
    "maxDepth" INTEGER NOT NULL,
    "maxPages" INTEGER NOT NULL,
    "status" "CrawlJobStatus" NOT NULL DEFAULT 'QUEUED',
    "stopReason" TEXT,
    "nextRequestAt" TIMESTAMP(3),
    "leaseId" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrawlJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrawlPage" (
    "id" SERIAL NOT NULL,
    "crawlJobId" INTEGER NOT NULL,
    "parentId" INTEGER,
    "linkId" INTEGER,
    "url" TEXT NOT NULL,
    "canonicalUrl" TEXT NOT NULL,
    "canonicalHash" CHAR(64) NOT NULL,
    "depth" INTEGER NOT NULL,
    "status" "CrawlPageStatus" NOT NULL DEFAULT 'PENDING',
    "createdLink" BOOLEAN NOT NULL DEFAULT true,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrawlPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrawlHostLease" (
    "hostname" VARCHAR(253) NOT NULL,
    "leaseId" TEXT,
    "leaseExpiresAt" TIMESTAMP(3),
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrawlHostLease_pkey" PRIMARY KEY ("hostname")
);

-- CreateIndex
CREATE INDEX "CrawlJob_ownerId_createdAt_idx" ON "CrawlJob"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "CrawlJob_status_nextRequestAt_idx" ON "CrawlJob"("status", "nextRequestAt");

-- CreateIndex
CREATE INDEX "CrawlJob_seedLinkId_idx" ON "CrawlJob"("seedLinkId");

-- CreateIndex
CREATE UNIQUE INDEX "CrawlPage_crawlJobId_canonicalHash_key" ON "CrawlPage"("crawlJobId", "canonicalHash");

-- CreateIndex
CREATE INDEX "CrawlPage_status_nextAttemptAt_idx" ON "CrawlPage"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "CrawlPage_linkId_idx" ON "CrawlPage"("linkId");

-- CreateIndex
CREATE INDEX "CrawlPage_parentId_idx" ON "CrawlPage"("parentId");

-- AddForeignKey
ALTER TABLE "CrawlJob" ADD CONSTRAINT "CrawlJob_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrawlJob" ADD CONSTRAINT "CrawlJob_seedLinkId_fkey" FOREIGN KEY ("seedLinkId") REFERENCES "Link"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrawlJob" ADD CONSTRAINT "CrawlJob_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "Collection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrawlPage" ADD CONSTRAINT "CrawlPage_crawlJobId_fkey" FOREIGN KEY ("crawlJobId") REFERENCES "CrawlJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrawlPage" ADD CONSTRAINT "CrawlPage_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CrawlPage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrawlPage" ADD CONSTRAINT "CrawlPage_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "Link"("id") ON DELETE SET NULL ON UPDATE CASCADE;
