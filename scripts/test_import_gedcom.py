import unittest

from scripts.import_gedcom import infer_atomic_families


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


if __name__ == "__main__":
    unittest.main()
