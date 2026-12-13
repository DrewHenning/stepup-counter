import { StatusBar } from 'expo-status-bar';

import { WorkoutScreen } from './src/screens/WorkoutScreen';

export default function App() {
  return (
    <>
      <WorkoutScreen />
      <StatusBar hidden />
    </>
  );
}
