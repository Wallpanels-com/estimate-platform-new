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

    def test_table_columns_keep_disabled_facts_out_of_scoring(self):
        rubric = DEFAULT | {"english":0, "experience":0, "drawings":100, "us_market":0}
        answers = {"English level":"B2+", "Technical drawings":"не читаю"}
        cv = {"fields":{"Years of experience":"3–5 лет"}}
        data = match_profile(answers,rubric,cv,include_columns=True)
        facts = data.pop("unscored")
        self.assertEqual(data,match_profile(answers,rubric,cv))
        self.assertEqual((data["score"],data["coverage"]),(0,1))
        self.assertEqual([(f["criterion"],f["short"]) for f in facts],
                         [("experience","range"),("english","B2+")])
        self.assertEqual((facts[0]["months"],facts[0]["answer"]),(36,"3–5 лет"))
        self.assertNotIn("unscored",match_profile({},rubric,include_columns=True))

    def test_free_text_english_column_preserves_answers_without_changing_scores(self):
        disabled = DEFAULT | {"english":0, "drawings":50}
        for answer in ("Понимаю английский, но не говорю свободно", "Читаю со словарём", "B2+"):
            form = {"Какой у вас уровень английского?":answer}
            for rubric in [DEFAULT,disabled]:
                base = match_profile(form,rubric)
                shown = match_profile(form,rubric,include_columns=True)
                self.assertEqual((base["score"],base["coverage"]),(shown["score"],shown["coverage"]))
                items = shown["evidence"] + shown.get("unscored",[])
                self.assertEqual([e["answer"] for e in items if e["criterion"]=="english"],[answer])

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
        self.assertEqual((a["score"],a["coverage"]),(45,3))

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

    def test_pasted_work_history_is_not_added_to_a_duplicate_cv_or_summary(self):
        original = ("Years of experience: Досвід роботи\n"
                    "Проєктний менеджер\nз 11.2025 по 11.2026 (1 рік)\u2028Робота з кресленнями, документами.\n"
                    "Проєктний менеджер\nз 01.2025 по 08.2025 (8 місяців)\n"
                    "Польовий координатор бригад відбудови\nз 08.2023 по 12.2024 (1 рік 5 місяців)\n"
                    "Sales Agent\nз 01.2021 по 07.2023\nEnglish level: просунутий\nUS market: -\nTechnical drawings: +")
        answers = {'Исходная анкета':original, 'Years of experience':'1 рік 8 місяців'}
        for cv in (None, {'fields':{'Years of experience':'Проєктний менеджер 01.2025–08.2025'}}):
            profile = match_profile(answers, DEFAULT|{'roles':INTERIOR_ROLES},cv,date(2026,12,16))
            self.assertEqual(profile['score'],52)
            self.assertEqual(profile['coverage'],3)
            self.assertEqual(profile['evidence'][0]['months'],37)
            self.assertEqual(profile['evidence'][2]['short'],'practice')
            self.assertEqual([e['points'] for e in profile['evidence']],[15,25,12,None])

    def test_dont_infer_skills_or_work_from_interests_and_missing_values(self):
        for raw in ('Хочу працювати з кресленнями', 'Без досвіду роботи з кресленнями',
                    'Technical drawings: +', 'Працювала у Revit', 'US market: -','USA','Can you read drawings?'):
            self.assertIsNone(match_profile({'Исходная анкета':raw})['score'],raw)
        result=match_profile({'Technical drawings':'не читаю','Исходная анкета':'Працювала з кресленнями'})
        self.assertEqual(result['score'],0)
        self.assertEqual(result['coverage'],1)

    def test_combine_three_sources(self):
        answers={'English level':'B2','Исходная анкета':'Работала с чертежами. 2 years working with US clients.'}
        cv={'fields':{'Years of experience':'Architect 01/2020 - 12/2022'}}
        result=match_profile(answers,DEFAULT,cv)
        self.assertEqual([row['origin'] for row in result['evidence']],['cv','form','text','text'])
        self.assertEqual(result['score'],15+20+12+20)
