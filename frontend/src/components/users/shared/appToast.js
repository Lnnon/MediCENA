import { createContext, useContext } from 'react'

export const SuccessToastContext = createContext(() => {})
export const useSuccessToast = () => useContext(SuccessToastContext)
