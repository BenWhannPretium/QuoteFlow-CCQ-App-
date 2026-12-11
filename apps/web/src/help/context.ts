import { createContext, useContext } from 'react';

/**
 * FB-63 (N1210-26): whether the help under each field shows ("Show field definitions"). True by default
 * and outside the signed-in app; `FieldDefinitionsProvider` sets it from the session. Kept apart from the
 * provider so the shared form components import nothing but React for it.
 */
export const FieldDefinitionsContext = createContext(true);

export const useShowFieldDefinitions = () => useContext(FieldDefinitionsContext);
