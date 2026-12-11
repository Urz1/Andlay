import { NativeModules, Platform } from 'react-native';

type WakeModuleShape = { start(phrase: string): Promise<boolean>; stop(): Promise<boolean> };
const mod = NativeModules.WakeModule as WakeModuleShape | undefined;

export const WakeService = {
  start: async (phrase: string): Promise<boolean> =>
    Platform.OS === 'android' && mod ? mod.start(phrase) : false,
  stop: async (): Promise<boolean> => (Platform.OS === 'android' && mod ? mod.stop() : false),
};
