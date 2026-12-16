import { createContext, useCallback, useState } from 'react';
import { getDarkTheme } from '../../utilities';

const IbutsuContext = createContext({ primaryType: 'project' });

const IbutsuContextProvider = (props) => {
  const [primaryType, setPrimaryType] = useState();
  const [primaryObject, setPrimaryObject] = useState();
  const [defaultDashboard, setDefaultDashboard] = useState();
  const [darkTheme, setDarkTheme] = useState(() => getDarkTheme());
  const [viewsVersion, setViewsVersion] = useState(0);
  const refreshViews = useCallback(() => setViewsVersion((v) => v + 1), []);

  return (
    <IbutsuContext
      value={{
        primaryType: primaryType,
        setPrimaryType: setPrimaryType,
        primaryObject: primaryObject,
        setPrimaryObject: setPrimaryObject,
        defaultDashboard: defaultDashboard,
        setDefaultDashboard: setDefaultDashboard,
        darkTheme: darkTheme,
        setDarkTheme: setDarkTheme,
        viewsVersion: viewsVersion,
        refreshViews: refreshViews,
      }}
    >
      {props.children}
    </IbutsuContext>
  );
};

export { IbutsuContext, IbutsuContextProvider };
