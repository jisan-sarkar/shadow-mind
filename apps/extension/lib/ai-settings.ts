import { createAiSettingsClient } from '@shadow-mind/ui';
import { SERVER_URL } from './api';

export const aiSettingsClient = createAiSettingsClient(SERVER_URL);
export const { changeAiSettings, readAiCapabilities, readAiSettings } = aiSettingsClient;
