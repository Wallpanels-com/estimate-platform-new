export type NumberValue = number | string | null;
export interface User {
  owner_preview?: boolean;
  hr_preview_pilot?: boolean;
  zone_ranges_enabled?: boolean;
  presentation_notes_enabled?: boolean;
  photo_pair_trial_enabled?: boolean;
  service_agreement_trial_enabled?: boolean;
  sales_control_enabled?: boolean;
  crm_reports_enabled?: boolean;
  hr_preview_sections?: readonly string[];
  hr_preview_team_enabled?: boolean;
  hr_design_enabled?: boolean;
  assignments_enabled?: boolean;
  employee_pilot_enabled?: boolean;
  employee_sections?: readonly string[];
  portal_managed?: boolean;
  id: string;
  email: string;
  name: string | null;
  role: string;
  is_active: boolean;
  onboarding_completed: boolean;
  agentation_enabled?: boolean;
  workspace_preview_enabled?: boolean;
  studio_enabled?: boolean;
  estimate_mode?: "view" | "create" | null;
  page_access?: import("./access").PageKey[] | null;
  can_manage_access?: boolean;
}
export interface LineItem {
  id: string;
  estimate_id: string;
  zone_id: string | null;
  section: string | null;
  sort_order: number;
  name: string;
  presentation_name?: string | null;
  description: string | null;
  calc_type: string;
  quantity: NumberValue;
  unit: string | null;
  unit_price: NumberValue;
  original_unit_price: NumberValue;
  total_price: NumberValue;
  is_tbd: boolean;
}
export interface Photo {
  id: string;
  zone_id: string;
  slot: number;
  file_path: string;
  original_name: string | null;
}
export interface Zone {
  id: string;
  estimate_id: string;
  sort_order: number;
  zone_type: string;
  label: string;
  room_name: string | null;
  wall_name: string | null;
  wall_width_ft: NumberValue;
  wall_height_ft: NumberValue;
  square_footage: NumberValue;
  linear_footage: NumberValue;
  notes: string | null;
  subtotal: NumberValue;
  line_items: LineItem[];
  images: Photo[];
}
export interface Estimate {
  zone_price_presentation?:
    import("../components/ZonePrices").ZonePriceSummary | null;
  manual_total_trial?: { amount: string | null; upper?: string | null } | null;
  work_groups_trial?: { enabled: boolean } | null;
  pdf_layout?: {
    proposal_brand?: "wallpanels" | "verona";
    presentation_options?: {
      show_prices?: boolean;
      show_grand_total?: boolean;
      show_calculations?: boolean;
    };
    presentation_tax?: {
      enabled: boolean;
      mode: "percent" | "amount";
      rate: string;
      amount: string;
    };
    final_zone_photo_pairs_trial?: Record<string, number[]>;
    private_preview_owner?: string;
    zone_presentation_notes_trial?: Record<
      string,
      { notes: string[]; override?: boolean }
    >;
    final_zone_photos?: Record<string, number>;
    [key: string]: unknown;
  } | null;
  source_estimate_id?: string | null;
  cover_image_id?: string | null;
  id: string;
  type: string;
  status: string;
  title: string | null;
  client_name: string | null;
  project_name: string | null;
  prepared_by: string | null;
  created_by_name?: string | null;
  updated_by_name?: string | null;
  estimate_date: string | null;
  description: string | null;
  notes: string | null;
  subtotal: NumberValue;
  final_total: NumberValue;
  markup_pct: NumberValue;
  discount_pct: NumberValue;
  manual_override: boolean;
  zones: Zone[];
  line_items: LineItem[];
  images: Photo[];
  created_at: string;
  updated_at: string;
}
export interface EstimateSummary {
  zone_price_presentation?:
    import("../components/ZonePrices").ZonePriceSummary | null;
  id: string;
  type: string;
  status: string;
  title: string | null;
  client_name: string | null;
  final_total: NumberValue;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}
export interface CalculatedItem {
  section: string;
  name: string;
  description?: string;
  calc_type: string;
  quantity: NumberValue;
  unit: string | null;
  unit_price: NumberValue;
  total_price: NumberValue;
}
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type PricingConfig = Record<string, JsonValue>;
export interface PricingOption {
  label_ru?: string;
  key: string;
  label: string;
  price?: number;
  rate?: number;
}
export interface PricingSchema {
  wall: {
    base_rates: PricingOption[];
    addons_sf: PricingOption[];
    addons_fixed: PricingOption[];
  };
  cabinet: {
    base_rates: PricingOption[];
    types: PricingOption[];
    addons_lf: PricingOption[];
    glass_doors: PricingOption[];
  };
  mirror: { rate: number; minimum: number; types?: PricingOption[] };
  services: Record<
    string,
    { label: string; label_ru?: string; default_price: number; unit: string }
  >;
  materials: Record<
    string,
    { label: string; label_ru?: string; addon_key: string | null }
  >;
  colors: { group: string; options: string[] }[];
}
