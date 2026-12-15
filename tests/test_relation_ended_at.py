import pytest
from helpers import employment_graph, run, utc, works_at

from selfgraph import ValidationError


def related(g, year):
    return [r.id for r in run(g.retrieve("Ann", as_of=utc(year))).subgraph.relations]


def test_an_insert_with_ended_at_writes_the_relation_already_ended():
    g = employment_graph("ended_at_insert", contradiction="supersede")
    [rel] = run(g.insert.facts({"relations": [works_at("acme", 1985, ended_at="1989-01-01")]})).relations
    assert (rel.event_time, rel.invalidated_at, rel.invalidated_by) == (utc(1985), utc(1989), None)
    assert related(g, 1987) == [rel.id]
    assert related(g, 1990) == []
    assert [v.revision for v in run(g.relations.versions(rel.id))] == [1]


def test_an_insert_with_ended_at_matches_an_insert_then_end():
    one = employment_graph("ended_at_one", contradiction="supersede")
    [given] = run(one.insert.facts({"relations": [works_at("acme", 1985, ended_at="1989-01-01")]})).relations
    two = employment_graph("ended_at_two", contradiction="supersede")
    run(two.insert.facts({"relations": [works_at("acme", 1985)]}))
    [rel] = run(two.relations.list()).items
    ended = run(two.relations.end(rel.id, at="1989-01-01"))
    fields = ("event_time", "is_current", "invalidated_at", "invalidated_by", "revision")
    assert [getattr(given, f) for f in fields] == [getattr(ended, f) for f in fields]


def test_inserting_the_same_ended_relation_again_writes_nothing_new():
    g = employment_graph("ended_at_replay", contradiction="supersede")
    facts = {"relations": [works_at("acme", 1985, ended_at="1989-01-01")]}
    run(g.insert.facts(facts))
    [again] = run(g.insert.facts(facts)).relations
    assert (again.invalidated_at, again.invalidated_by) == (utc(1989), None)
    assert [v.revision for v in run(g.relations.versions(again.id))] == [1]


def test_an_ended_relation_frees_its_slot_for_the_next_one_in_the_same_insert():
    g = employment_graph("ended_at_slot", contradiction="supersede")
    facts = {"relations": [works_at("acme", 1985, ended_at="1989-01-01"), works_at("globex", 1990)]}
    acme, globex = run(g.insert.facts(facts)).relations
    assert (acme.invalidated_at, acme.invalidated_by) == (utc(1989), None)
    assert globex.is_current
    assert [r.to_entity for r in run(g.relations.list()).items] == ["company:globex"]


def test_ended_at_must_come_after_the_start():
    g = employment_graph("ended_at_errors", contradiction="supersede")
    with pytest.raises(ValidationError) as before:
        run(g.insert.facts({"relations": [works_at("acme", 1985, ended_at="1980-01-01")]}))
    assert (before.value.code, before.value.field) == ("invalid_argument", "ended_at")
    with pytest.raises(ValidationError) as unstarted:
        run(g.insert.facts({"relations": [works_at("acme", ended_at="1980-01-01")]}))
    assert unstarted.value.field == "ended_at"
    assert run(g.relations.list()).items == []
