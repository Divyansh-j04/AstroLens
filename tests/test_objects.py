"""objects.json is the contract every phase reads, so check it strictly."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.main import load_objects
from app.schemas import ObjectCatalogue, SpaceObject

OBJECTS_FILE = Path(__file__).resolve().parents[1] / "backend" / "app" / "data" / "objects.json"

EXPECTED_IDS = {
    "sun", "mercury", "venus", "earth", "moon", "mars", "jupiter", "saturn", "uranus", "neptune",
    "orion_nebula", "crab_nebula", "ring_nebula", "eagle_nebula", "carina_nebula", "horsehead_nebula",
    "pleiades", "beehive_cluster", "hercules_cluster", "omega_centauri",
    # significant moons, added Nov 17
    "phobos", "deimos", "io", "europa", "ganymede", "callisto", "titan", "enceladus", "mimas", "rhea", "iapetus",
    "miranda", "ariel", "titania", "oberon", "triton",
}


def test_all_36_objects_validate():
    objects = load_objects()
    assert len(objects) == 36  # 20 from the plan + 16 moons added on Nov 17
    assert {o.id for o in objects} == EXPECTED_IDS


def test_group_counts_match_the_plan():
    groups = [o.group for o in load_objects()]
    assert groups.count("solar_system") == 26  # Sun, 8 planets, our Moon, 16 more moons
    assert groups.count("nebula") == 6
    assert groups.count("star_cluster") == 4


def test_every_moon_orbits_a_planet_in_the_catalogue():
    objects = {o.id: o for o in load_objects()}
    moons = [o for o in objects.values() if o.parent]
    assert len(moons) == 17
    for m in moons:
        assert m.parent in objects and objects[m.parent].orbit_au, m.id
        assert m.orbit_km and m.orbit_km > objects[m.parent].radius_km, m.id  # orbits outside its planet


def test_axis_tilts_match_nasa_fact_sheets():
    # The IAU pole directions in objects.json, turned into tilts against the planet's orbit
    # (approximated by the ecliptic, whose north pole is at RA 270, Dec 66.56), must agree with
    # NASA's planetary fact sheets: Earth 23.4, Uranus 97.8 (on its side), Venus 177.4 (upside down).
    import math

    nasa_obliquity = {"sun": 7.25, "mercury": 0.03, "venus": 177.4, "earth": 23.4, "mars": 25.2,
                      "jupiter": 3.1, "saturn": 26.7, "uranus": 97.8, "neptune": 28.3}

    def unit(ra, dec):
        ra, dec = math.radians(ra), math.radians(dec)
        return (math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec))

    ecliptic_pole = unit(270, 66.5607)
    objects = {o.id: o for o in load_objects()}
    for body, expected in nasa_obliquity.items():
        pole = unit(objects[body].pole_ra_deg, objects[body].pole_dec_deg)
        tilt = math.degrees(math.acos(sum(a * b for a, b in zip(pole, ecliptic_pole))))
        if objects[body].rotation_hours < 0:  # IAU "north" is on Earth's north side; NASA uses the spin axis
            tilt = 180 - tilt
        # orbits are inclined a few degrees to the ecliptic (Mercury 7), so allow for that
        assert abs(tilt - expected) < (7.5 if body == "mercury" else 2.0), (body, round(tilt, 2))
    # retrograde spinners: Venus and Uranus
    assert objects["venus"].rotation_hours < 0 and objects["uranus"].rotation_hours < 0
    assert all(o.tidally_locked for o in objects.values() if o.parent)


def test_every_planet_has_orbit_elements_matching_its_distance():
    objects = load_objects()
    planets = [o for o in objects if o.orbit_au and not o.parent]
    assert len(planets) == 8
    for p in planets:
        assert p.orbit_elements, p.id
        assert abs(p.orbit_elements.a[0] - p.orbit_au) / p.orbit_au < 0.01, p.id  # semi-major axis = mean distance
        assert 0 <= p.orbit_elements.e[0] < 0.21, p.id  # Mercury's orbit is the most oval
    assert all(o.orbit_elements is None for o in objects if not o.orbit_au)  # the Sun, moons, deep sky


def test_every_moon_has_mean_elements_matching_its_distance():
    objects = load_objects()
    for m in (o for o in objects if o.parent):
        el = m.moon_elements
        assert el, m.id
        assert abs(el.a_km - m.orbit_km) / m.orbit_km < 0.01, m.id
    assert all(o.moon_elements is None for o in objects if not o.parent)
    by_id = {o.id: o for o in objects}
    assert by_id["moon"].moon_elements.frame == "ecliptic"
    assert by_id["triton"].moon_elements.i_deg > 90  # Triton orbits backwards
    assert by_id["iapetus"].moon_elements.i_deg > 7  # tilted well away from Saturn's rings


def test_uranus_rings_lie_between_the_planet_and_its_moons():
    objects = {o.id: o for o in load_objects()}
    uranus = objects["uranus"]
    assert uranus.rings and len(uranus.rings) == 11
    nearest_moon = min(o.orbit_km for o in objects.values() if o.parent == "uranus")  # Miranda
    for ring in uranus.rings:
        assert uranus.radius_km < ring.radius_km - ring.width_km / 2, ring.name
        assert ring.radius_km + ring.width_km / 2 < nearest_moon, ring.name
    assert max(uranus.rings, key=lambda r: r.width_km).name == "ζ"  # the wide faint dusty ring
    assert max((r for r in uranus.rings if r.name != "ζ"), key=lambda r: r.width_km).name == "ε"


def test_scene_mode_matches_group():
    for o in load_objects():
        expected = "solar_system" if o.group == "solar_system" else "deep_space"
        assert o.scene_mode == expected, o.id


def test_aliases_are_unique_across_objects():
    # /navigate matches typed text to aliases, so one alias must not point to two objects
    seen: dict[str, str] = {}
    for o in load_objects():
        for alias in [o.name, *o.aliases]:
            key = alias.lower()
            assert key not in seen, f"'{alias}' used by both {seen[key]} and {o.id}"
            seen[key] = o.id


def test_schema_rejects_deep_space_object_without_coordinates():
    raw = json.loads(OBJECTS_FILE.read_text(encoding="utf-8"))
    crab = next(o for o in raw if o["id"] == "crab_nebula")
    del crab["ra_deg"]
    with pytest.raises(ValidationError):
        SpaceObject.model_validate(crab)


def test_schema_rejects_duplicate_ids():
    raw = json.loads(OBJECTS_FILE.read_text(encoding="utf-8"))
    with pytest.raises(ValidationError):
        ObjectCatalogue.model_validate(raw + [raw[0]])
