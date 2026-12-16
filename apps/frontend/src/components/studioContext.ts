import { createContext, useContext } from "react";
export const StudioContext = createContext(false);
export const useStudio = () => useContext(StudioContext);
