import unittest

from scripts.import_gedcom import drop_partner_children, infer_atomic_families


class TestInferAtomicFamilies(unittest.TestCase):
    """Atomic-family inference merges children across married partners."""

    def test_child_of_one_parent_is_added_to_two_parent_family(self):
        people = {
            "P1": {"id": "P1", "parent_family": None},
            "P2": {"id": "P2", "parent_family": None},
            "C1": {"id": "C1", "parent_family": "F1"},
            "C2": {"id": "C2", "parent_family": None},
        }
        families = [
            {"id": "F1", "father": "P1", "mother": "P2", "children": ["C1"]},
            {"id": "F2", "father": "P2", "mother": None, "children": ["C2"]},
        ]
        infer_atomic_families(families, people)

        self.assertIn("C2", families[0]["children"])
        self.assertEqual(people["C2"]["parent_family"], "F1")
        self.assertEqual(people["C1"]["parent_family"], "F1")

    def test_child_with_two_parent_family_is_not_reparented(self):
        people = {
            "P1": {"id": "P1", "parent_family": None},
            "P2": {"id": "P2", "parent_family": None},
            "P3": {"id": "P3", "parent_family": None},
            "C1": {"id": "C1", "parent_family": "F2"},
        }
        families = [
            {"id": "F1", "father": "P1", "mother": "P2", "children": []},
            {"id": "F2", "father": "P2", "mother": "P3", "children": ["C1"]},
        ]
        infer_atomic_families(families, people)

        self.assertIn("C1", families[0]["children"])
        self.assertEqual(people["C1"]["parent_family"], "F2")

    def test_single_parent_family_unchanged(self):
        people = {
            "P1": {"id": "P1", "parent_family": None},
            "C1": {"id": "C1", "parent_family": None},
        }
        families = [
            {"id": "F1", "father": "P1", "mother": None, "children": ["C1"]},
        ]
        infer_atomic_families(families, people)

        self.assertEqual(families[0]["children"], ["C1"])


class TestPartnerAsChild(unittest.TestCase):
    """A spouse must never end up as a child of their own union."""

    def test_partner_listed_as_child_is_dropped(self):
        people = {
            "H": {"id": "H", "parent_family": None},
            "W": {"id": "W", "parent_family": "U1"},
            "C": {"id": "C", "parent_family": "U1"},
        }
        families = [{"id": "U1", "father": "H", "mother": "W", "children": ["C", "W"]}]
        self.assertEqual(drop_partner_children(families, people), 1)
        self.assertEqual(families[0]["children"], ["C"])
        self.assertIsNone(people["W"]["parent_family"])

    def test_inference_never_adds_a_partner_as_child(self):
        people = {
            "H": {"id": "H", "parent_family": None},
            "W": {"id": "W", "parent_family": "U0"},
            "C": {"id": "C", "parent_family": None},
        }
        families = [
            {"id": "U0", "father": "H", "mother": None, "children": ["W"]},
            {"id": "U1", "father": "H", "mother": "W", "children": ["C"]},
        ]
        infer_atomic_families(families, people)
        self.assertNotIn("W", families[1]["children"])
        self.assertNotIn("H", families[1]["children"])


if __name__ == "__main__":
    unittest.main()
