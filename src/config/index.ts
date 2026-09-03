import { Environment } from "@/constants/environment";

export default interface Configurations {
    env: Environment;
    port: number;
    databaseUrl: string;
    frontendOrigin: string;
    adminApiKey: string;
}
