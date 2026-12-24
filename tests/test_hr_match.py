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


class SmmScoringTests(unittest.TestCase):
    rubric = DEFAULT | dict(drawings=0, us_market=15, skills=35, years=2, level="B2",
                            tools="Instagram, TikTok, Meta Business Suite, CapCut, Adobe Premiere Pro, "
                                  "Canva, ChatGPT, AI Content Creation, AI Video Editing, Social Media Analytics")

    def score(self, answers):
        return match_profile(answers, self.rubric, as_of=date(2026, 12, 24), vacancy_name="SMM")

    def test_local_levels_without_rewriting_responses(self):
        for label, expected in [('середній',15), ('середній рівень',15), ('вище середнього',25),
                                ('початковий',0), ('нижче середнього',0), ('Pre-Intermediate',0),
                                ('C2',25), ('B1',15), ('вивчаю',None)]:
            result = self.score({'English level':label})
            self.assertEqual(result['score'],expected,label)
            self.assertEqual(result['evidence'][1]['answer'],label)
        self.assertIsNone(match_profile({'English level':'середній'}, self.rubric)['score'])

    def test_professional_context_and_deduplication(self):
        answers = {'Skills':'Відеомонтаж у CapCut, Canva AI, Canva, Premiere Pro',
                   'Опыт':'Вела Instagram і Tik Tok. Створювала контент у Canva.',
                   'Исходная анкета':'Tools: Chat GPT, CapCut. Не працюю в Meta Business Suite.'}
        result = self.score(answers)
        self.assertEqual(result['evidence'][-1]['short'],'6/10')
        self.assertEqual(result['score'],21)
        for s in ['Instagram: @example', 'Contacts: TikTok', 'https://instagram.com/portfolio',
                  'Не працюю в Canva', 'Хочу створювати контент у Canva', 'CanvaPro editor',
                  'Email: editor@instagram.com', 'Used CapCut?', 'Відео в CanvaPro']:
            self.assertIsNone(self.score({'Исходная анкета':s})['score'],s)

    def test_calendar_overlap_cutoff_and_original_years(self):
        data = self.score({'Опыт':'Editor\nлютий 2025 – вересень 2025\nSMM\nлипень 2025 - грудень 2025'})
        self.assertEqual(data['evidence'][0]['months'],11)
        data = self.score({'Опыт':'SMM\n2019 – 2023\nОсвіта\n2010 – 2016'})
        item = data['evidence'][0]
        self.assertEqual((data['score'],item['months'],item['short']), (25,36,'minimum'))
        self.assertIn('2019 – 2023',item['answer'])
        self.assertNotIn('01.2020',item['answer'])
        self.assertIsNone(self.score({'Опыт':'2028 – 2030'})['score'])
        self.assertEqual(self.score({'Опыт':'Немає досвіду роботи'})['score'],0)
        self.assertIsNone(self.score({})['score'])

    def test_full_scale_without_redistribution(self):
        data = {'Опыт':'SMM 2020 - 2025','English level':'вище середнього','Skills':self.rubric['tools']}
        self.assertEqual(self.score(data)['score'],85)
        self.assertEqual(self.score({**data,'US market':'4 years'})['score'],100)

    def test_market_duration_is_bound_to_work_not_country_or_total_tenure(self):
        a = self.score({'Опыт':'4,5 роки роботи зі страховим агентством на ринку США'})
        self.assertEqual(a['evidence'][2]['points'], 15)
        b = self.score({'Опыт':'SMM\nтрав 2024 — вер 2025\nСтратегія під ринок США\n'
                                  'Editor\nлютий 2020 — березень 2024\nРобота в Україні'})
        self.assertEqual(b['evidence'][2]['points'],12)
        c = self.score({'Опыт':'SMM\n03.2026 — 07.2026\nПросування на ринку США'})
        self.assertEqual(c['evidence'][2]['points'],6)
        for s in ['SMM\n2020 - 2025\nUSA, Florida', 'SMM 01.2020-12.2025\nНе працюю на ринку США',
                  '5 років досвіду в Україні. Хочу працювати на ринку США',
                  '5 років досвіду в Україні та вихід на ринок США',
                  'США, 3 роки', 'Знання американського ринку',
                  'SMM 01.2020-12.2025\nАвто з США', 'Маю досвід на ринку США']:
            self.assertIsNone(self.score({'Опыт':s})['evidence'][2]['points'],s)
        self.assertEqual(self.score({'US market':'нет', 'Опыт':'4 роки роботи на ринку США'})['evidence'][2]['points'],0)


class RecruiterCorrections(unittest.TestCase):
    def test_strict_facts_only(self):
        from app.services.hr_match import ScoreChanges
        for patch in [{'score':100}, {'english':'C8'}, {'experience':-1}, {'experience':True},
                      {'experience':841}, {'skills':'Canva'}, {'drawings':25}, {'us_market':'unknown'}]:
            with self.assertRaises(ValueError):
                ScoreChanges(**patch)
        with self.assertRaises(ValueError):
            ScoreChanges(skills=[]).merge({}, DEFAULT)

    def test_no_data_zero_and_restored_values(self):
        for key,value in [('english','none'), ('drawings','none'), ('us_market','none'), ('experience',0)]:
            with self.subTest(key=key):
                state=match_profile({},overrides={key:value},include_columns=True)
                self.assertEqual((state['coverage'],state['score']),(1,0))
                self.assertIsNone(next(i for i in state['evidence'] if i['criterion']==key)['automatic']['points'])
        rules = DEFAULT | dict(level='B2')
        for level in ('B2','C1','C2'):
            result=match_profile({'English level':'A1'},rules,overrides={'english':level})
            self.assertEqual(result['score'],25)
            self.assertEqual(result['evidence'][1]['short'],level)
        self.assertIsNone(match_profile({},overrides={})['score'])
