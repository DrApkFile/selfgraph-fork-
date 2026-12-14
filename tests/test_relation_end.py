import pytest
from helpers import employment_graph, run, utc, works_at

from selfgraph import NotFoundError, ValidationError


def acme_from_2001(prefix):
    g = employment_graph(prefix, contradiction="supersede")
    run(g.insert.facts({"relations": [works_at("acme", 2001)]}))
    [rel] = run(g.relations.list()).items
    return g, rel


def related(g, year):
    return [r.id for r in run(g.retrieve("Ann", as_of=utc(year))).subgraph.relations]


def test_an_ended_relation_holds_until_its_end_and_keeps_its_version():
    g, rel = acme_from_2001("end_holds")
    ended = run(g.relations.end(rel.id, at="2004-03-01"))
    assert (ended.is_current, ended.invalidated_at, ended.invalidated_by) == (False, utc(2004, 3), None)
    assert related(g, 2002) == [rel.id]
    assert related(g, 2006) == []
    assert run(g.relations.list()).items == []
    assert [(v.revision, v.invalidated_at) for v in run(g.relations.versions(rel.id))] == [(1, utc(2004, 3))]


def test_an_ended_relation_frees_its_max_count_slot_for_a_later_one():
    g, rel = acme_from_2001("end_slot")
    run(g.relations.end(rel.id, at="2004-03-01"))
    run(g.insert.facts({"relations": [works_at("globex", 2005)]}))
    [old] = run(g.relations.versions(rel.id))
    assert (old.invalidated_at, old.invalidated_by) == (utc(2004, 3), None)
    assert [r.to_entity for r in run(g.relations.list()).items] == ["company:globex"]


def test_ending_needs_a_current_relation_and_a_time_after_it_began():
    g, rel = acme_from_2001("end_errors")
    with pytest.raises(ValidationError) as early:
        run(g.relations.end(rel.id, at="2000-01-01"))
    assert (early.value.code, early.value.field) == ("invalid_argument", "at")
    run(g.relations.end(rel.id, at="2004-03-01"))
    with pytest.raises(ValidationError) as again:
        run(g.relations.end(rel.id, at="2005-01-01"))
    assert again.value.code == "relation_invalidated"
    assert "was ended at 2004-03-01T00:00:00Z" in str(again.value)
    with pytest.raises(NotFoundError):
        run(g.relations.end("relation:missing", at="2005-01-01"))


def test_a_relation_created_again_after_its_end_holds_again():
    g, rel = acme_from_2001("end_reassert")
    run(g.relations.end(rel.id, at="2004-03-01"))
    back = run(g.relations.create("person:ann", "WORKS_AT", "company:acme", event_time="2008-01-01"))
    assert back.id == rel.id and back.is_current
    assert related(g, 2006) == []
    assert related(g, 2009) == [rel.id]
