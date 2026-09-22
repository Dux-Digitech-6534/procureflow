import frappe
from procureflow.advance import get_advance_cap_settings, ADVANCE_CAP_PCT_KEY, ADVANCE_CAP_ENABLED_KEY

def run():
    frappe.set_user("Administrator")
    db_pct = frappe.db.sql("select defvalue from `tabDefaultValue` where defkey=%s and parent='__default'", ADVANCE_CAP_PCT_KEY)
    db_en = frappe.db.sql("select defvalue from `tabDefaultValue` where defkey=%s and parent='__default'", ADVANCE_CAP_ENABLED_KEY)
    print("DB rows: pct=", db_pct, "enabled=", db_en)
    print("cached view:", get_advance_cap_settings())
    # restore authoritative value: enabled, 100%
    frappe.db.set_global(ADVANCE_CAP_ENABLED_KEY, 1)
    frappe.db.set_global(ADVANCE_CAP_PCT_KEY, 100.0)
    frappe.db.commit()
    frappe.defaults.clear_cache()
    frappe.clear_cache()
    print("AFTER: DB pct =", frappe.db.sql("select defvalue from `tabDefaultValue` where defkey=%s and parent='__default'", ADVANCE_CAP_PCT_KEY),
          "| get:", get_advance_cap_settings())
    # what does the tolerance panel actually use?
    from procureflow import react_api
    print("tolerance endpoint:", react_api.get_tolerance())
