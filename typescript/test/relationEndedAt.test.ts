import { expect, it } from "vitest";

import { type SelfGraph, ValidationError } from "../src/index.js";
import { forEachStore, freshGraphs, SINGLE_EMPLOYER, type StoreSpec, worksAt } from "./helpers.js";

const utc = (year: number, month = 1): Date => new Date(Date.UTC(year, month - 1, 1));

function suite(spec: StoreSpec): void {
  const fresh = freshGraphs(spec, "endedat");

  const employment = async (): Promise<SelfGraph> => {
    const g = fresh({ schema: SINGLE_EMPLOYER, contradiction: "supersede" });
    await g.insert.facts({
      entities: [
        { type: "Person", name: "Ann" },
        { type: "Company", name: "Acme" },
        { type: "Company", name: "Globex" },
      ],
    });
    return g;
  };
  const endedAt = (to: string, year: number | undefined, ended: string) => ({
    ...worksAt("person:ann", to, year),
    ended_at: ended,
  });
  const related = async (g: SelfGraph, year: number): Promise<string[]> =>
    (await g.retrieve("Ann", { as_of: utc(year) })).subgraph.relations.map((r) => r.id);

  it("an insert with ended_at writes the relation already ended", async () => {
    const g = await employment();
    const [rel] = (await g.insert.facts({ relations: [endedAt("company:acme", 1985, "1989-01-01")] })).relations;
    expect([rel!.event_time, rel!.invalidated_at, rel!.invalidated_by]).toEqual([utc(1985), utc(1989), null]);
    expect(await related(g, 1987)).toEqual([rel!.id]);
    expect(await related(g, 1990)).toEqual([]);
    expect((await g.relations.versions(rel!.id)).map((v) => v.revision)).toEqual([1]);
  });

  it("an insert with ended_at matches an insert then end", async () => {
    const one = await employment();
    const [given] = (await one.insert.facts({ relations: [endedAt("company:acme", 1985, "1989-01-01")] })).relations;
    const two = await employment();
    const [rel] = (await two.insert.facts({ relations: [worksAt("person:ann", "company:acme", 1985)] })).relations;
    const ended = await two.relations.end(rel!.id, { at: "1989-01-01" });
    const pick = (r: typeof ended) => [r.event_time, r.is_current, r.invalidated_at, r.invalidated_by, r.revision];
    expect(pick(given!)).toEqual(pick(ended));
  });

  it("inserting the same ended relation again writes nothing new", async () => {
    const g = await employment();
    const facts = { relations: [endedAt("company:acme", 1985, "1989-01-01")] };
    await g.insert.facts(facts);
    const [again] = (await g.insert.facts(facts)).relations;
    expect([again!.invalidated_at, again!.invalidated_by]).toEqual([utc(1989), null]);
    expect((await g.relations.versions(again!.id)).map((v) => v.revision)).toEqual([1]);
  });

  it("an ended relation frees its slot for the next one in the same insert", async () => {
    const g = await employment();
    const [acme, globex] = (
      await g.insert.facts({
        relations: [endedAt("company:acme", 1985, "1989-01-01"), worksAt("person:ann", "company:globex", 1990)],
      })
    ).relations;
    expect([acme!.invalidated_at, acme!.invalidated_by]).toEqual([utc(1989), null]);
    expect(globex!.is_current).toBe(true);
    expect((await g.relations.list()).items.map((r) => r.to_entity)).toEqual(["company:globex"]);
  });

  it("ended_at must come after the start", async () => {
    const g = await employment();
    const before = await g.insert
      .facts({ relations: [endedAt("company:acme", 1985, "1980-01-01")] })
      .catch((e: unknown) => e);
    expect(before).toBeInstanceOf(ValidationError);
    expect([(before as ValidationError).code, (before as ValidationError).field]).toEqual([
      "invalid_argument",
      "ended_at",
    ]);
    const unstarted = await g.insert
      .facts({ relations: [endedAt("company:acme", undefined, "1980-01-01")] })
      .catch((e: unknown) => e);
    expect((unstarted as ValidationError).field).toBe("ended_at");
    expect((await g.relations.list()).items).toEqual([]);
  });
}

await forEachStore("relation ended_at", suite);
