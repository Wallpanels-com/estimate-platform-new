"""Local version switch. V1 is frozen; V2 changes presentation only."""

# Retain the existing layout-test imports for the frozen V1 contract.
from .pre_estimate_v1 import _fonts, _gallery, _item_detail, _zone_pages
from pathlib import Path
import tempfile
from .proposal_brands import brand_key
from .proposal_display import presentation_view, display_options
from .final_estimate_service import load_company_slides, compose_final_pdf, FinalEstimatePdfError


class _PreEstimateView:
    """Final-only markup must not leak into the frozen Pre renderers."""
    markup_pct = 0

    def __init__(self, estimate):
        self._estimate = estimate

    def __getattr__(self, name):
        return getattr(self._estimate, name)


def design_version():
    from app.core.config import settings

    return settings.PRE_ESTIMATE_DESIGN


def generate_pre_estimate(est, output_path):
    brand = brand_key(est)
    # Validate the selected appendix before rendering any partial proposal.
    company = load_company_slides() if brand == "wallpanels" else load_company_slides(brand=brand)
    selected_photos = getattr(est, "cover_image_id", None) or any(
        hasattr(zone, "_presentation_slots") for zone in getattr(est, "zones", [])
    )
    if (
        design_version() == "v1" and brand == "wallpanels"
        and display_options(est).show_prices
        and not getattr(est, "_agreement_scope", False)
        and not getattr(est, "_pre_range_summary", None)
        and not getattr(est, "_presentation_notes_enabled", False)
        and not getattr(est, "_show_work_groups", False)
        and not selected_photos
    ):
        from .pre_estimate_v1 import generate_pre_estimate as render
    else:
        from .pre_estimate_v2 import generate_pre_estimate as render
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='pre-client-', dir=output_path.parent) as folder:
        try:
            client = render(presentation_view(_PreEstimateView(est)), Path(folder) / 'client.pdf')
        except (OSError, ValueError) as error:
            raise FinalEstimatePdfError(str(error)) from error
        return compose_final_pdf(client, output_path, company)
