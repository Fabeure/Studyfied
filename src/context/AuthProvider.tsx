import {
  Dispatch,
  ReactNode,
  SetStateAction,
  createContext,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";

type User = {
  accessToken: string;
  refreshToken: string;
  email: string;
  userId: string;
  name: string;
};

interface UserContextType {
  user: User;
  setUser: Dispatch<SetStateAction<User>>;
  promptLogin: boolean;
  setPromptLogin: Dispatch<SetStateAction<boolean>>;
  handleLogout: () => void;
}

const backendApi = `${process.env.VITE_BACKEND_API}/api/`;
const authEndpoint = `${process.env.VITE_BACKEND_API}/api/v1/authenticate`;

const loggedOutUser: User = {
  accessToken: "",
  refreshToken: "",
  email: "",
  userId: "",
  name: "",
};

const defaultUserState = {
  user: loggedOutUser,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  setUser: (_user: User) => {},
  promptLogin: false,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  setPromptLogin: (_prompt: boolean) => {},
  handleLogout: () => {},

} as UserContextType;

const fetchLocalUser = (): User => {
  // Check for user data in localStorage on component mount
  const localStorageUser = localStorage.getItem("user");
  if (localStorageUser) {
    try {
      // Parse and validate user data (optional)
      const parsedUser = JSON.parse(localStorageUser);
      // You can add validation logic here if needed (e.g., check for required fields)
      return parsedUser;
    } catch (error) {
      console.error("Error parsing user data from localStorage:", error);
      // Handle parsing error (e.g., remove invalid data)
      localStorage.removeItem("user");
    }
  }
  return defaultUserState.user;
};

const AuthContext = createContext(defaultUserState);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [promptLogin, setPromptLogin] = useState(false);
  const [user, setUser] = useState<User>(fetchLocalUser());
  // The interceptor reads the latest tokens from here, not from a stale closure.
  const userRef = useRef(user);

  const handleLogout = () => {
    if (user.refreshToken)
      axios
        .post(`${authEndpoint}/logout`, { refreshToken: user.refreshToken })
        .catch(() => {});
    setUser(loggedOutUser);
  };

  // Update localStorage when user changes
  useEffect(() => {
    userRef.current = user;
    localStorage.setItem("user", JSON.stringify(user));
  }, [user]);

  // On a backend 401: refresh once (shared by concurrent 401s), then retry with the new token.
  // Layout effect, so it is registered before pages send requests from their effects.
  useLayoutEffect(() => {
    let refreshing: Promise<string> | null = null;
    const refreshOnce = () =>
      (refreshing ??= axios
        .post(`${authEndpoint}/refresh`, {
          refreshToken: userRef.current.refreshToken,
        })
        .then((res) => {
          userRef.current = {
            ...userRef.current,
            accessToken: res.data.accessToken,
            refreshToken: res.data.refreshToken,
          };
          setUser(userRef.current);
          return userRef.current.accessToken;
        })
        .finally(() => (refreshing = null)));

    const interceptor = axios.interceptors.response.use(
      undefined,
      async (error: AxiosError) => {
        const config = error.config as
          | (InternalAxiosRequestConfig & { retried?: boolean })
          | undefined;
        const url = config?.url ?? "";
        if (
          error.response?.status !== 401 ||
          !config ||
          config.retried ||
          !url.startsWith(backendApi) ||
          url.startsWith(authEndpoint)
        )
          return Promise.reject(error);
        config.retried = true;

        let accessToken = userRef.current.accessToken;
        // A request sent with an already replaced token just retries with the current one.
        if (config.headers.Authorization === `Bearer ${accessToken}`) {
          try {
            accessToken = await refreshOnce();
          } catch {
            setUser(loggedOutUser);
            setPromptLogin(true);
            return Promise.reject(error);
          }
        }
        config.headers.Authorization = `Bearer ${accessToken}`;
        return axios(config);
      }
    );
    return () => axios.interceptors.response.eject(interceptor);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, setUser, promptLogin, setPromptLogin, handleLogout }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;
