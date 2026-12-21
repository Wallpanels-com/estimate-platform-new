import {rowHover} from "./rowHover";
import { useLayoutEffect } from "react";
import { Outlet } from "react-router-dom";
import { IconContext } from "@phosphor-icons/react";
import "@fontsource-variable/onest";
import "@fontsource-variable/manrope";
import { StudioContext } from "./studioContext";
import { DesignProvider } from "./PortalDesign";
import calendar from "./studio-date.css?inline";
import base from "../portal-design.css?inline";
import theme from "../studio.css?inline";
import recruitment from "../pages/studio-recruitment.css?inline";

import mail from "../pages/studio-mail.css?inline";

const styles = [base, theme, recruitment, calendar, mail].join("\n");
// The style node belongs to this authenticated route tree only. Even global
// dialog and popover rules disappear on sign-out or an account change.
export default function StudioSurface() {
  useLayoutEffect(rowHover, []);
  useLayoutEffect(() => {
    document.body.dataset.portalDesign = "studio";
    return () => {
      delete document.body.dataset.portalDesign;
    };
  }, []);
  return (
    <StudioContext.Provider value={true}>
      <IconContext.Provider value={{ weight: "regular", size: 18 }}>
        <style>{styles}</style>
        <DesignProvider>
          <Outlet />
        </DesignProvider>
      </IconContext.Provider>
    </StudioContext.Provider>
  );
}
