"""Regression checks for the score displayed in recruitment."""
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
from app.services.hr_match import DEFAULT, INTERIOR_ROLES, Rubric, match_profile
from app.services.hr_resume import work_periods


class MatchTests(unittest.TestCase):
    def test_no_redistribution_and_no_personal_features(self):
        answers = {"English level":"B2+", "Years of experience":"1 рік 8 місяців"}
        match = match_profile(answers)
        self.assertEqual((match["score"],match["coverage"]), (28,2))
        self.assertEqual([row["points"] for row in match["evidence"]],[8,20,None,None])
        personal = dict(age=22,sex="male",email="someone@example.org",phone="+7",country="USA",
                        notes="5 years",source="work",status="contacted",priority=True)
        self.assertEqual(match,match_profile({**answers,**personal}))
        self.assertIsNone(match_profile(personal)["score"])
        self.assertEqual(match_profile({"Technical drawings":"нет"})["score"],0)

    def test_month_union_and_roles(self):
        dates = work_periods("Work experience\nArchitect\nJan 2021 – Dec 2021\n"
            "Project manager\n07/2021 - 06/2022\nSales\n01.2016 - 12.2020\n"
            "Architect\n2023-01 - present\nEducation\nUniversity\n01.2010 - 12.2015")
        cv={"date":"2023-06-29","fields":{"Years of experience":dates}}
        a=match_profile({"Years of experience":"10 years"},DEFAULT|{"roles":INTERIOR_ROLES},cv)
        self.assertEqual(a["score"],10)
        row=a["evidence"][0]
        self.assertEqual((row["months"],row["origin"]),(24,"cv"))
        self.assertNotIn("Sales",row["answer"])
        self.assertNotIn("University",dates)

    def test_dates_cap_and_bad_periods(self):
        for raw in ("Architect 05.2024–04.2024", "Architect 01.2027–нині","2022", "без данных"):
            self.assertIsNone(match_profile({"Опыт":raw},as_of=date(2026,12,16))["score"])
        for raw in ("от_1_года_до_3_лет","1–3 года","1–3"):
            self.assertEqual(match_profile({"Опыт":raw})["score"],5)
        a=match_profile({"Опыт":"Асистент проєктного менеджера · 1 рік 8 місяців. Координація бригад · 08.2023–12.2024.",
                         "English level":"просунутий","Technical drawings":"Робота з кресленнями та документацією"},
                        DEFAULT|{"roles":INTERIOR_ROLES})
        self.assertEqual((a["score"],a["coverage"]),(33,2))

    def test_weights_english_tools_and_us(self):
        r=Rubric(english=50,experience=0,drawings=0,us_market=20,skills=30,level="B2",tools="CAD, Revit, Excel").model_dump()
        form={"English level":"B2","US market":"10 лет","Skills":"AutoCAD, Excel"}
        a=match_profile(form,r,{"fields":{"English level":"A1","Skills":"Excel, REVIT"}})
        self.assertEqual(a["score"],90)
        self.assertEqual(a["evidence"][-1]["short"],"2/3")
        for raw,score in [("нет",0),("менее 1 года",10),("2 years",20),("3+",25)]:
            self.assertEqual(match_profile({"US market":raw})["score"],score)

    def test_validate(self):
        for invalid in [dict(english=99),dict(english=25.5),dict(years=0),dict(level="C3"),
                        dict(age=10),dict(drawings=0,skills=25,tools=" , ")]:
            with self.assertRaises(ValueError):
                Rubric(**invalid)
