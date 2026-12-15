from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from app.services.employee_directory import resolve_employee, with_directory, directory_entry
from app.services.employee_pilot import initial_data
from app.services.hr_preview_sources import EMPLOYEES_ID


class DirectoryTests(TestCase):
    def setUp(self):
        self.uid = uuid4()
        self.row = dict(source_id=EMPLOYEES_ID, source_tab='Main', source_row=6,
                        phone='@Test_User\n+380000000000', email='Person@example.invalid',
                        status='Active', department='Design', name='Example', title='Designer',
                        start_date='2022-03-01', employment='Full time', location='UA',
                        notes='Never project notes', source_url='https://example.invalid')
        self.links = {str(self.uid): 'test_user'}

    def resolve(self, *rows, bindings=None, login='owner', allow_email=False):
        return resolve_employee(rows or [self.row], self.uid, login,
                                self.links if bindings is None else bindings, allow_email=allow_email)

    def test_only_unique_active_colleague_thumbnails(self):
        from app.services import employee_directory as directory
        row = dict(self.row, name='Test Person')
        user = (self.uid, 'test', 'Test Person')
        with patch.multiple(directory.settings, HR_PREVIEW_SYNC_ENABLED=True,
                            ALLOW_SELF_REGISTRATION=False, EMPLOYEE_DIRECTORY_HANDLES='{}'), patch.object(
                directory, 'get_section', return_value={'rows': [row]}) as read:
            self.assertEqual(directory.colleague_handles([user]), self.links)
            self.assertEqual(directory.colleague_handles([user, (uuid4(), 'other', 'Test Person')]), {})
            read.return_value = {'rows': [row, row]}
            self.assertEqual(directory.colleague_handles([user]), {})
            read.return_value = {'rows': [dict(row, status='Inactive')]}
            self.assertEqual(directory.colleague_handles([user]), {})

    def test_public_thumbnail_variants_do_not_change_identity(self):
        from app.services import employee_directory as directory
        row = dict(self.row, name='Example Ihor')
        account = (self.uid, 'staff', 'Igor Example')
        with patch.multiple(directory.settings, HR_PREVIEW_SYNC_ENABLED=True,
                            ALLOW_SELF_REGISTRATION=False, EMPLOYEE_DIRECTORY_HANDLES='{}'), patch.object(
                directory, 'get_section', return_value={'rows': [row]}) as read:
            self.assertEqual(directory.colleague_handles([account]), self.links)
            self.assertIsNone(directory.directory_entry(self.uid, 'staff'))
            self.assertEqual(directory.colleague_handles([account, (uuid4(), 'alias', 'Ihor Example')]), {})
            self.assertEqual(directory.colleague_handles([account, (uuid4(), self.row['email'], 'Another')]).get(str(self.uid)), None)
            read.return_value = {'rows': [row, dict(row, name='Igor Example')]}
            self.assertEqual(directory.colleague_handles([account]), {})

    def test_mixed_contact_and_limited_projection(self):
        self.assertEqual(self.resolve(), dict(display_name='Example', phone='+380000000000',
                          location='Украина', contact_email='Person@example.invalid', telegram='test_user',
                          department='Design', title='Designer', employment='Full time', start_date='2022-03-01'))
        self.assertEqual(self.resolve(dict(self.row, phone='@test_user', email=''))['phone'], '')
        self.assertEqual(self.resolve(dict(self.row, phone='@test_user', location='Another'))['location'], '')

    def test_ambiguous_or_wrong_source_never_matches(self):
        self.assertIsNone(self.resolve(self.row, dict(self.row, source_row=7)))
        self.assertIsNone(self.resolve(bindings={**self.links, 'other': 'test_user'}))
        for key, value in [('source_tab','Archive'), ('source_id','other'), ('status','Inactive'),
                           ('phone','@other_user'), ('phone','@test_user @another')]:
            self.assertIsNone(self.resolve(dict(self.row, **{key:value}), login=self.row['email'], allow_email=True))
        self.assertEqual(self.resolve(dict(self.row, source_row=17, status='Paused')), self.resolve())

    def test_email_must_be_unique_managed_and_not_bound_elsewhere(self):
        options = dict(bindings={}, login=self.row['email'].lower(), allow_email=True)
        self.assertEqual(self.resolve(**options), self.resolve())
        self.assertIsNone(self.resolve(self.row, self.row, **options))
        self.assertIsNone(self.resolve(**{**options, 'allow_email':False}))
        self.assertIsNone(self.resolve(**{**options, 'bindings':{'different': 'test_user'}}))
        self.assertIsNone(self.resolve(**{**options, 'login':'Example'}))

    def test_local_edits_and_avatar_never_switch_identity(self):
        state = initial_data()
        state['profile'].update(avatar_handle='another_user', location='Львов')
        view = with_directory(state, self.resolve())
        self.assertEqual(view['profile']['location'], 'Львов')
        self.assertEqual(view['profile']['avatar_handle'], 'another_user')
        self.assertEqual(view['profile']['phone'], '+380000000000')
        self.assertEqual(view['directory']['telegram'], 'test_user')
        self.assertEqual(state['profile']['phone'], '')
        self.assertNotIn('directory', state)
        self.assertIs(with_directory(state, None), state)

    def test_disabled_or_invalid_links_do_not_fetch_data(self):
        with patch('app.services.employee_directory.settings') as config, patch('app.services.employee_directory.get_section') as read:
            config.HR_PREVIEW_SYNC_ENABLED = False
            self.assertIsNone(directory_entry(self.uid, 'owner'))
            config.HR_PREVIEW_SYNC_ENABLED = True
            config.EMPLOYEE_DIRECTORY_HANDLES = 'invalid'
            self.assertIsNone(directory_entry(self.uid, 'owner'))
            read.assert_not_called()
