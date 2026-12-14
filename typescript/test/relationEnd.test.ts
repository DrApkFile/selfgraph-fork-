import { expect, it } from "vitest";

import { NotFoundError, type SelfGraph, ValidationError } from "../src/index.js";
import { forEachStore, freshGraphs, SINGLE_EMPLOYER, type StoreSpec, worksAt } from "./helpers.js";

const utc = (year: number, month = 1): Date => new Date(Date.UTC(year, month - 1, 1));

function suite(spec: StoreSpec): void {
  const fresh = freshGraphs(spec, "relend");

  async function acmeFrom2001(): Promise<[SelfGraph, string]> {
    const g = fresh({ schema: SINGLE_EMPLOYER, contradiction: "supersede" });
    await g.insert.facts({
      entities: [
        { type: "Person", name: "Ann" },
        { type: "Company", name: "Acme" },
        { type: "Company", name: "Globex" },
      ],
      relations: [worksAt("person:ann", "company:acme", 2001)],
    });
    const [rel] = (await g.relations.list()).items;
    return [g, rel!.id];
  }

  const related = async (g: SelfGraph, year: number): Promise<string[]> =>
    (await g.retrieve("Ann", { as_of: utc(year) })).subgraph.relations.map((r) => r.id);

  it("an ended relation holds until its end and keeps its version", async () => {
    const [g, id] = await acmeFrom2001();
    const ended = await g.relations.end(id, { at: "2004-03-01" });
    expect([ended.is_current, ended.invalidated_at, ended.invalidated_by]).toEqual([false, utc(2004, 3), null]);
    expect(await related(g, 2002)).toEqual([id]);
    expect(await related(g, 2006)).toEqual([]);
    expect((await g.relations.list()).items).toEqual([]);
    const versions = await g.relations.versions(id);
    expect(versions.map((v) => [v.revision, v.invalidated_at])).toEqual([[1, utc(2004, 3)]]);
  });

  it("an ended relation frees its max_count slot for a later one", async () => {
    const [g, id] = await acmeFrom2001();
    await g.relations.end(id, { at: "2004-03-01" });
    await g.insert.facts({ relations: [worksAt("person:ann", "company:globex", 2005)] });
    const [old] = await g.relations.versions(id);
    expect([old!.invalidated_at, old!.invalidated_by]).toEqual([utc(2004, 3), null]);
    expect((await g.relations.list()).items.map((r) => r.to_entity)).toEqual(["company:globex"]);
  });

  it("ending needs a current relation and a time after it began", async () => {
    const [g, id] = await acmeFrom2001();
    const early = await g.relations.end(id, { at: "2000-01-01" }).catch((e: unknown) => e);
    expect(early).toBeInstanceOf(ValidationError);
    expect([(early as ValidationError).code, (early as ValidationError).field]).toEqual(["invalid_argument", "at"]);
    await g.relations.end(id, { at: "2004-03-01" });
    const again = await g.relations.end(id, { at: "2005-01-01" }).catch((e: unknown) => e);
    expect((again as ValidationError).code).toBe("relation_invalidated");
    expect((again as ValidationError).message).toContain("was ended at 2004-03-01T00:00:00Z");
    await expect(g.relations.end("relation:missing", { at: "2005-01-01" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("a relation created again after its end holds again", async () => {
    const [g, id] = await acmeFrom2001();
    await g.relations.end(id, { at: "2004-03-01" });
    const back = await g.relations.create("person:ann", "WORKS_AT", "company:acme", { event_time: "2008-01-01" });
    expect([back.id, back.is_current]).toEqual([id, true]);
    expect(await related(g, 2006)).toEqual([]);
    expect(await related(g, 2009)).toEqual([id]);
  });
}

await forEachStore("relations.end", suite);
