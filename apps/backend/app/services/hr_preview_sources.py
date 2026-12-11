"""Audited HR spreadsheet allowlist. No credentials or personal records."""

SOURCE_ALLOWLIST: dict[str, str] = {
    "1rxoOL44FEcMvhM3RCitYRTyZVoMQErSGdtcUGdXRXck": "ПМ",
    "10JTmeHP4ul0tGu6d1NqmyGAIFcCDxh1d3q-0ziotrgE": "Сборщики мебели",
    "1wkuPQmGu1ktl4ZRon3kkavqdpN8u3OyTZATzAfrIb1g": "Закупщики",
    "1voiR1l9IQwZepcavTJpjwcrqlQ0Ll2ccbOICxBpgC5o": "ПМ ассистент",
    "1E7de8CzERYiQI8SgK4C2aIUfOK_O5eY8yIuG8TyuUZY": "Бухгалтер",
    "1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU": " Sales manager сводная",
    "1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY": "Все вакансии",
    "1wgp6NuzNFVRd7xJiLgOTBKI77wfvDCHD5VPIdoANAQI": "Business Development Manager",
    "1aC4W_9rY5K9KEfYKziU_-RoMlqiDJfa_nv7MYVcUUkM": "Ассистенты - кандидаты ",
    "1_H39ZvMMm08vgfRFQ-Fs2OJisiYsEYKs0goFE8IDPXI": "СОО операційний директор",
    "1WeekeJKt0Rg5z1XM-pSb3kEIjRgVJPdURaPiN5Vmly0": "AI Business Automation Specialist",
    "1d7gUXz1Tma8GSgUNIz7NOF4r6NqNB8VtdHkxx8_mN0Y": "Кошторисники",
    "1ajHdopHIYAAgsODI4rlKX-RRXBSLf2koKiq2TBa0f5c": "Финансовый директор",
    "18IzVKt0a-sVAz69fa71e9Aur2z9QFKiG3PGiHMc86jA": "Конструктор (Mozaik)",
    "1CD2ztNo1yelYG5TJstgoleg3snb-fD0IkC8JQ5TSaxM": "Sketchup дизайнеры",
    "17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo": "Копия Кандидати",
    "1Z2XQp9WZpyVGvW9_48tP9wG3KPVRlJL7QsOFDbau-q0": "Директор по реализации",
    "1M9xrRyUH1BP9NyZJASeUj6iAt8juo-mXK_uonPCRRLc": "Главный конструктор технолог",
    "1xxX-Kp77Km9iWH4M1pHpSy-YXeEoEuohZLYM5aYz-K0": "Head of sales",
    "1tcWgMpiMckNmgZM9FpuKSbdIiNV78L_89BCEbex2bds": "ССО Коммерческий директор",
    "11L4q8krQNFEscj0T2IqHMpZTxiCVucYgxM1qfiY5C2I": "Клиент менеджер",
    "1hjWTCozDHu_LyJNEsxwJqc8QCTD7dRl1Ta6DrxZv3ck": "Sales_Manager_WP",
    "1fSccL0JWEFYVGDIC9x-q0PffZ4p8dFU92f7dweE6QNA": "Маркетолог",
    "115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ": "Candidates local sales ",
    "1qh-bC4RpoQGLRaHKb7A7xMXsxhByO30j3aVSA29Ys3Q": "технологи конструкторы Сводная по кандидатам",
    "1NhWpOARuT_RGkKC_D9vLCC_LsyyIlxsSNyUUuzGr0_8": "Candidates",
    "1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI": "Lead-forms_Майстри меблів",
    "1UWkS3rIf0uYGFwfnaiHBvfZX2yTQhnBHZRAIb2JA8k8": "Lead-forms_конструктори_меблів",
    "1tCvnGAKKoWn-PmIIgP0o5JW4LMwmR562axz7EBnp44U": "Marketer_WP",
    "1XWxwEUCNTvdJrVssCZSkgJp6Ib9kJzHtjfBI4nhPBYM": "Project_Manager_WP",
    "1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA": "Фото-Видео Майами/Тампа",
    "1ctwQJ16ixdi96DwN4AmGtrqxenKeSzowpccR2RZsL9Y": "Сборщики мебели_WP",
    "1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI": "Employees Wall Panels",
    "19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU": "Vacations - Report"
}

EMPLOYEES_ID = "1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI"
VACATIONS_ID = "19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU"

# Exact worksheet names observed in Google's XLSX export (Excel length/character limits).
# Keys remain canonical Google tab titles; source links use the audited Google gid.
SOURCE_EXPORT_TITLES = {
    '115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ': {
        'Удалённый сейлз Подбор Январь 2026': 'Удалённый сейлз Подбор Январь 2',
        'Partner Interior Designer / High-Ticket Design Sales Partner': 'Partner Interior Designer  High',
        'Interior Designer / Managing Partner – Miami 03.06': 'Interior Designer  Managing Par',
        ' Partner Interior Designer/Sales Partner 03.06': ' Partner Interior DesignerSales',
        'Construction Sales Manager | Luxury Remodeling & Home Additions': 'Construction Sales Manager | Lu',
        'LUXURY REMODELING SALES CONSULTANT': 'LUXURY REMODELING SALES CONSULT',
        'Sales Partner / Managing Partner – Luxury Remodeling & Construction': 'Sales Partner  Managing Partner',
        'SALES EXECUTIVE – HIGH-TICKET REMODELING PROJECTS': 'SALES EXECUTIVE – HIGH-TICKET R',
    }
}
