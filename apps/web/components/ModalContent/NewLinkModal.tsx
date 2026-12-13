import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import CollectionSelection from "@/components/InputSelect/CollectionSelection";
import TagSelection from "@/components/InputSelect/TagSelection";
import TextInput from "@/components/TextInput";
import unescapeString from "@/lib/client/unescapeString";
import { useRouter } from "next/router";
import Modal from "../Modal";
import { useTranslation } from "next-i18next";
import { useCollections } from "@linkwarden/router/collections";
import toast from "react-hot-toast";
import {
  PostLinkSchema,
  PostLinkSchemaType,
} from "@linkwarden/lib/schemaValidation";
import { Button } from "@/components/ui/button";
import { Separator } from "../ui/separator";
import { useAddLink } from "@linkwarden/router/links";
import Checkbox from "../Checkbox";
import {
  ABSOLUTE_CRAWL_PAGE_LIMIT,
  DEFAULT_CRAWL_PAGE_LIMIT,
  MAX_CRAWL_DEPTH,
} from "@linkwarden/lib/crawlUrl";

const clamp = (value: number, maximum: number) =>
  Math.min(maximum, Math.max(1, value));

type Props = {
  onClose: () => void;
};

export default function NewLinkModal({ onClose }: Props) {
  const { t } = useTranslation();
  const initial = {
    name: "",
    url: "",
    description: "",
    type: "url",
    tags: [],
    collection: {
      id: undefined,
      name: "",
    },
    crawl: {
      depth: 0,
      maxPages: DEFAULT_CRAWL_PAGE_LIMIT,
    },
  } as PostLinkSchemaType;

  const addLink = useAddLink({
    toast,
    t,
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState<PostLinkSchemaType>(initial);

  const crawlDepth = link.crawl?.depth ?? 0;
  const setCrawl = (crawl: { depth?: number; maxPages?: number }) =>
    setLink({
      ...link,
      crawl: {
        depth: crawlDepth,
        maxPages: link.crawl?.maxPages ?? DEFAULT_CRAWL_PAGE_LIMIT,
        ...crawl,
      },
    });
  const [optionsExpanded, setOptionsExpanded] = useState(false);
  const router = useRouter();
  const { data: collections = [] } = useCollections();

  const setCollection = (e: any) => {
    if (e?.__isNew__) e.value = undefined;
    setLink({
      ...link,
      collection: { id: e?.value, name: e?.label },
    });
  };

  const setTags = (selectedOptions: any = []) => {
    const tagNames = selectedOptions.map((option: any) => ({
      name: option.label,
    }));
    setLink({ ...link, tags: tagNames });
  };

  useEffect(() => {
    if (router.pathname.startsWith("/collections/") && router.query.id) {
      const currentCollection = collections.find(
        (e) => e.id == Number(router.query.id)
      );

      if (currentCollection && currentCollection.ownerId)
        setLink({
          ...initial,
          collection: {
            id: currentCollection.id,
            name: currentCollection.name,
          },
        });
    } else
      setLink({
        ...initial,
        collection: { name: "Unorganized" },
      });
  }, []);

  useLayoutEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async () => {
    const dataValidation = PostLinkSchema.safeParse(link);

    if (!dataValidation.success)
      return toast.error(
        `Error: ${
          dataValidation.error.issues[0].message
        } [${dataValidation.error.issues[0].path.join(", ")}]`
      );

    addLink.mutateAsync(link).then(
      (created) => {
        if (created?.crawlJobId) toast.success(t("crawl_queued"));
      },
      () => {}
    );
    onClose();
  };

  return (
    <Modal toggleModal={onClose}>
      <p className="text-xl font-thin">{t("create_new_link")}</p>

      <Separator className="my-3" />

      <div className="grid grid-flow-row-dense sm:grid-cols-5 gap-3">
        <div className="sm:col-span-3 col-span-5">
          <p className="mb-2">{t("link")}</p>
          <TextInput
            ref={inputRef}
            value={link.url || ""}
            onChange={(e) => setLink({ ...link, url: e.target.value })}
            placeholder={t("link_url_placeholder")}
            className="bg-base-200"
          />
        </div>
        <div className="sm:col-span-2 col-span-5">
          <p className="mb-2">{t("collection")}</p>
          {link.collection?.name && (
            <CollectionSelection
              onChange={setCollection}
              defaultValue={{
                value: link.collection?.id,
                label: link.collection?.name || "Unorganized",
              }}
            />
          )}
        </div>
      </div>
      {optionsExpanded && (
        <div className="mt-5 grid sm:grid-cols-2 gap-3">
          <div>
            <p className="mb-2">{t("name")}</p>
            <TextInput
              value={link.name}
              onChange={(e) => setLink({ ...link, name: e.target.value })}
              placeholder={t("link_name_placeholder")}
              className="bg-base-200"
            />
          </div>
          <div>
            <p className="mb-2">{t("tags")}</p>
            <TagSelection
              onChange={setTags}
              defaultValue={
                link.tags?.map((e) => ({ label: e.name, value: e.id })) || []
              }
            />
          </div>
          <div className="sm:col-span-2">
            <p className="mb-2">{t("description")}</p>
            <textarea
              value={unescapeString(link.description || "") || ""}
              onChange={(e) =>
                setLink({ ...link, description: e.target.value })
              }
              placeholder={t("link_description_placeholder")}
              className="resize-none w-full h-32 rounded-md p-2 border-neutral-content bg-base-200 focus:border-primary border-solid border outline-none duration-100"
            />
          </div>
          <div className="sm:col-span-2 rounded-md bg-base-200 p-3">
            <Checkbox
              label={t("crawl_linked_pages")}
              state={crawlDepth > 0}
              onClick={() => setCrawl({ depth: crawlDepth > 0 ? 0 : 1 })}
            />

            {crawlDepth > 0 && (
              <div className="grid sm:grid-cols-2 gap-3 mt-2">
                <label className="flex flex-col gap-2">
                  <span className="text-sm">{t("crawl_depth")}</span>
                  <input
                    type="number"
                    min={1}
                    max={MAX_CRAWL_DEPTH}
                    value={crawlDepth}
                    onChange={(event) =>
                      setCrawl({
                        depth: clamp(
                          Number(event.target.value) || 1,
                          MAX_CRAWL_DEPTH
                        ),
                      })
                    }
                    className="input input-bordered bg-base-100 w-full"
                  />
                </label>

                <label className="flex flex-col gap-2">
                  <span className="text-sm">{t("crawl_page_limit")}</span>
                  <input
                    type="number"
                    min={1}
                    max={ABSOLUTE_CRAWL_PAGE_LIMIT}
                    value={link.crawl?.maxPages ?? DEFAULT_CRAWL_PAGE_LIMIT}
                    onChange={(event) =>
                      setCrawl({
                        maxPages: clamp(
                          Number(event.target.value) ||
                            DEFAULT_CRAWL_PAGE_LIMIT,
                          ABSOLUTE_CRAWL_PAGE_LIMIT
                        ),
                      })
                    }
                    className="input input-bordered bg-base-100 w-full"
                  />
                </label>

                <p className="sm:col-span-2 text-xs text-neutral">
                  {t("crawl_depth_help")}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      <div className="flex justify-between items-center mt-5">
        <Button
          variant="ghost"
          size="sm"
          className="flex items-center px-2 w-fit text-sm"
          onClick={() => setOptionsExpanded(!optionsExpanded)}
        >
          <p>{optionsExpanded ? t("hide_options") : t("more_options")}</p>
          <i className={`bi-chevron-${optionsExpanded ? "up" : "down"}`} />
        </Button>
        <Button variant="primary" onClick={submit}>
          {t("create_link")}
        </Button>
      </div>
    </Modal>
  );
}
