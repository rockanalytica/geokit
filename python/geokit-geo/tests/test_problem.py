import pickle

from geokit_geo.problem import Problem


def test_serialises_as_the_other_languages_do():
    p = Problem("crs.unknown", "'X' names no known CRS", crs="X")
    assert str(p) == "'X' names no known CRS"
    assert p.to_json() == {
        "code": "crs.unknown",
        "english": "'X' names no known CRS",
        "params": {"crs": "X"},
    }
    assert Problem("a.b", "c").to_json() == {"code": "a.b", "english": "c"}


def test_crosses_to_another_process_whole():
    p = pickle.loads(pickle.dumps(Problem("crs.unknown", "no such CRS", crs="X")))
    assert isinstance(p, Problem)
    assert p.to_json() == {"code": "crs.unknown", "english": "no such CRS", "params": {"crs": "X"}}
