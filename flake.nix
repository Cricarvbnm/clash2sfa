{
  description = "Clash/Mihomo YAML to sing-box (1.14+) JSON subscription converter";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
      mkPackage =
        pkgs:
        pkgs.buildNpmPackage {
          pname = "clash2sfa";
          version = "0.1.0";
          src = ./.;

          npmDepsHash = "sha256-5nbRL/ks7r3B0uOUUFlSkDHbD13Spb5H/fn9UuDsAts=";
          dontNpmBuild = true;
          doCheck = true;

          checkPhase = ''
            runHook preCheck
            node --test test/*.test.mjs
            runHook postCheck
          '';

          installPhase = ''
            runHook preInstall

            mkdir -p "$out/lib/clash2sfa" "$out/bin"
            cp package.json "$out/lib/clash2sfa/"
            cp -r src node_modules "$out/lib/clash2sfa/"

            cat > "$out/bin/clash2sfa" <<EOF
            #!/bin/sh
            exec ${pkgs.nodejs}/bin/node "$out/lib/clash2sfa/src/server.mjs" "\$@"
            EOF
            chmod +x "$out/bin/clash2sfa"

            runHook postInstall
          '';

          meta = {
            description = "Self-hosted Clash/Mihomo YAML to sing-box (1.14+) JSON converter with built-in QR Web UI";
            license = pkgs.lib.licenses.agpl3Only;
            mainProgram = "clash2sfa";
            platforms = systems;
          };
        };
    in
    {
      overlays.default = final: _prev: {
        clash2sfa = mkPackage final;
      };

      packages = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          pkg = mkPackage pkgs;
        in
        {
          clash2sfa = pkg;
          default = pkg;
        }
      );

      apps = forAllSystems (system: {
        default = {
          type = "app";
          program = "${self.packages.${system}.default}/bin/clash2sfa";
        };
      });

      checks = forAllSystems (system: {
        clash2sfa = self.packages.${system}.default;
      });

      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShellNoCC {
            packages = [ pkgs.nodejs ];
          };
        }
      );
    };
}
