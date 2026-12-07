import {defineConfig,loadEnv} from 'vite';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig(({mode}) => {
  const env=loadEnv(mode,process.cwd(),'');
  return {
    plugins:[tailwindcss()],
    envPrefix:'REACT_APP_',
    build:{outDir:'build'},
    server:{host:'0.0.0.0',port:Number(env.PORT || 3000),strictPort:true}
  };
});
